import { z } from "zod";

// 成果物の中身（コード定義書 12章）。小さなものはここに持ち、画像と HTML はファイルにして場所だけ持つ

// 絵の場所。"file:…" は files/ の中、"demo:…" は試作品で描いていた見本の絵
export const ImageRef = z.string().regex(/^(file|demo):/);

const Choice = z.object({
  key: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  recommended: z.boolean()
});

const DiffLine = z.object({ sign: z.enum([" ", "+", "-"]), text: z.string() });
const DiffFile = z.object({
  path: z.string(),
  added: z.number().int(),
  removed: z.number().int(),
  // 変わった所ごとに1つ。画像などの、行で比べられないファイルは空
  hunks: z.array(
    z.object({
      old_start: z.number().int(),
      new_start: z.number().int(),
      context: z.string(),
      lines: z.array(DiffLine)
    })
  ),
  // 長すぎて、最後に出していない行数
  more: z.number().int()
});

export const ArtifactContent = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("image"),
    caption: z.string(),
    images: z.array(z.object({ label: z.string(), src: ImageRef }))
  }),
  z.object({
    kind: z.literal("comparison"),
    options: z.array(Choice.extend({ image: ImageRef }))
  }),
  z.object({ kind: z.literal("choices"), options: z.array(Choice) }),
  z.object({
    kind: z.literal("table"),
    note: z.string(),
    rows: z.array(z.array(z.string())),
    total: z.string().nullable()
  }),
  z.object({
    kind: z.literal("chart"),
    note: z.string(),
    shape: z.discriminatedUnion("form", [
      z.object({
        form: z.literal("bars"),
        labels: z.array(z.string()),
        values: z.array(z.number()),
        // くらべる線（いつもの値）
        base: z.number().nullable()
      }),
      z.object({ form: z.literal("progress"), done: z.number().int(), left: z.number().int() })
    ])
  }),
  z.object({
    kind: z.literal("report"),
    total: z.string(),
    steps: z.array(z.object({ name: z.string(), estimate: z.string(), weight: z.number() }))
  }),
  z.object({
    kind: z.literal("prototype"),
    // HTML の試作品。見本（demo）のときは空
    html_pages: z.array(z.object({ name: z.string(), src: ImageRef })),
    demo: z.object({ fields: z.array(z.string()), button: z.string() }).nullable()
  }),
  z.object({
    kind: z.literal("code_change"),
    added: z.number().int(),
    removed: z.number().int(),
    pull_request: z
      .object({ repo: z.string(), number: z.number().int(), head: z.string(), base: z.string() })
      .nullable(),
    files: z.array(DiffFile)
  }),
  z.object({
    kind: z.literal("test_result"),
    summary: z.string().nullable(),
    // failed は、落ちたもの
    rows: z.array(z.object({ name: z.string(), result: z.string(), failed: z.boolean().optional() }))
  }),
  z.object({ kind: z.literal("command"), line: z.string() }),
  z.object({ kind: z.literal("error"), line: z.string(), note: z.string() }),
  z.object({
    kind: z.literal("post"),
    text: z.string(),
    account_name: z.string(),
    account: z.string(),
    // AI が作った画像の案と、選んでいる番号
    images: z.array(z.object({ name: z.string(), src: ImageRef })),
    chosen_image: z.number().int()
  }),
  z.object({ kind: z.literal("file"), src: ImageRef, size: z.number().int() })
]);

export const Artifact = z.object({
  id: z.string(),
  item_id: z.string(),
  message_id: z.string().nullable(),
  // 見出し。空なら種類の名前を出す
  name: z.string(),
  content: ArtifactContent
});
export type ArtifactContent = z.infer<typeof ArtifactContent>;
export type Artifact = z.infer<typeof Artifact>;
