import AVFoundation
import Foundation
import Speech

struct Request: Decodable {
    let locale: String
    let hints: [String]
}

func send(_ type: String, _ text: String = "") {
    guard var line = try? JSONEncoder().encode(["type": type, "text": text]) else { return }
    line.append(10)
    FileHandle.standardOutput.write(line)
}

@available(macOS 26.0, *)
func recognize(_ request: Request) async throws {
    guard SpeechTranscriber.isAvailable,
          let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: request.locale))
    else { return send("unsupported") }
    let transcriber = SpeechTranscriber(locale: locale, transcriptionOptions: [],
        reportingOptions: [.volatileResults, .fastResults], attributeOptions: [])
    if !(await SpeechTranscriber.installedLocales.contains(locale)),
       let install = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
        send("preparing")
        try await install.downloadAndInstall()
    }
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    let context = AnalysisContext()
    context.contextualStrings[.general] = Array(request.hints.prefix(100))
    try await analyzer.setContext(context)
    let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000,
        channels: 1, interleaved: false)!
    try await analyzer.prepareToAnalyze(in: format)
    async let results: Void = {
        for try await result in transcriber.results {
            send(result.isFinal ? "fixed" : "draft", String(result.text.characters))
        }
    }()
    let (stream, input) = AsyncStream<AnalyzerInput>.makeStream()
    send("ready")
    // 読み取り待ちで認識を止めない。100ミリ秒ずつ、端数も渡す
    DispatchQueue.global().async {
        defer { input.finish() }
        while let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1600) {
            let count = fread(buffer.int16ChannelData![0], 2, 1600, stdin)
            if count == 0 { break }
            buffer.frameLength = AVAudioFrameCount(count)
            if case .terminated = input.yield(AnalyzerInput(buffer: buffer)) { break }
        }
    }
    if let last = try await analyzer.analyzeSequence(stream) {
        try await analyzer.finalizeAndFinish(through: last)
        try await results
    } else {
        await analyzer.cancelAndFinishNow()
        _ = try? await results
    }
    send("done")
}

// 言語の準備中でも親が終了したら残らないようにする
let parent = getppid()
guard parent > 1 else { exit(1) }
let watcher = DispatchSource.makeProcessSource(identifier: parent, eventMask: .exit, queue: .global())
watcher.setEventHandler { exit(1) }
watcher.resume()
guard getppid() == parent else { exit(1) }
if #available(macOS 26.0, *) {
    do {
        guard let line = readLine() else { exit(0) }
        try await recognize(JSONDecoder().decode(Request.self, from: Data(line.utf8)))
    } catch {
        send("failed")
    }
} else {
    send("unsupported")
}
