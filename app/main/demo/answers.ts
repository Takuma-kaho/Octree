// デモデータ仕様書。日時は初回起動から何分前かで持つ。
export const answers = {
  itm_D01: {
    answers: [
      [
        "変わ",
        '<p>書き込みを1列に並べて、前の書き込みが終わるまで次を待つようにしました。変更は <code>queue.ts</code> がほとんどです。</p><pre><span class="lang">ts</span><span class="tk-c">// 前の書き込みが終わってから、次を始める</span>\n<span class="tk-k">await</span> queue.<span class="tk-f">enqueue</span>(() =&gt; store.<span class="tk-f">write</span>(note));</pre>'
      ],
      [
        "危な|リスク",
        "書き込みが少しだけ遅くなります（1回あたり約10ms）。メモを大量に読み込むときだけ気づくかもしれません。"
      ],
      ["テスト|足り", "オフラインから戻る場面は3件あります。電池が切れかけのときの場面は、まだありません。"]
    ],
    promote: "マージして。書き込みの遅さは、来週ベンチマークを取って報告して。",
    to_draft: false
  },
  itm_D02: {
    answers: [
      [
        "違い|くわしく|比較",
        "項目の数で向き不向きが変わります。<table><tr><th></th><th>A</th><th>B</th><th>C</th></tr><tr><td>いまの8項目</td><td>◯</td><td>◎</td><td>◯</td></tr><tr><td>20項目に増えたら</td><td>◎</td><td>△</td><td>◯</td></tr><tr><td>見た目の軽さ</td><td>◯</td><td>◎</td><td>◯</td></tr></table>"
      ],
      [
        "前提|合って",
        "前提は「来月、通知と同期の設定が12項目増える」です（設計メモより）。増えないなら B も十分ありです。"
      ],
      [
        "あなた|どれ|おすすめ",
        "A です。増える前提なら、あとから作り直さずに済みます。よく使う3項目を上に固定すれば、B の軽さにも近づけます。"
      ]
    ],
    promote: "A でいく。よく使う3項目は、いちばん上に固定して。",
    to_draft: false
  },
  itm_D03: {
    answers: [
      [
        "安全",
        "sharp は画像を縮めるための、よく使われる部品です。入れると、プロジェクトが約30MB大きくなります。"
      ],
      [
        "入れない",
        "写真を軽くする作業ができません。別のやり方（Macの標準の道具を使う）もありますが、遅くなります。"
      ]
    ],
    promote: "今回だけ許す。終わったら、増えた容量を教えて。",
    to_draft: false
  },
  itm_D04: {
    answers: [
      [
        "大きさ|サイズ",
        "新しい写真は縦長です。トップの枠は横長なので、上下を切ることになります。料理が切れない位置で切れます。"
      ],
      ["前回|頼まれ", "11月は「メニューの値段を税込みで」と頼まれています。写真の指定はありませんでした。"],
      ["短く", "「写真ありがとうございます。今日中に差し替えて、リンクを送ります。」ではどうでしょう。"]
    ],
    promote:
      "写真ありがとうございます。今日中に差し替えて、リンクを送ります。縦長なので、料理が切れない位置で上下を整えますね。",
    to_draft: true
  },
  itm_D05: {
    answers: [
      [
        "残り|2件",
        "ダークモードの色の修正と、iPadの画面対応です。どちらも作業中で、今日中に終わる見込みです。"
      ],
      ["遅れ", "iPadの画面対応が少しだけ遅れぎみです。それでも木曜には終わります。"]
    ],
    promote: "いけそう。残りはダークモードの色とiPad対応の2件で、どちらも今日中に終わる見込み。",
    to_draft: true
  },
  itm_D09: {
    answers: [
      ["なぜ|止ま", "オフラインから戻るのを待つテストで、戻る合図が来ないまま待ち続けていました。"],
      [
        "飛ば|大丈夫",
        "このテストは今回の作業と関係ありません。飛ばしても、今回の変更の確かめには影響しません。"
      ]
    ],
    promote: "そのテストは飛ばしてやり直して。止まった理由は、別の作業として調べておいて。",
    to_draft: false
  },
  itm_D11: {
    answers: [
      ["電話|理由", "当日に遅れる・来ないときの連絡のためです。メールより早く届きます。"],
      [
        "やめる|増え",
        '<p>増えやすいです。過去の予約では、途中でやめた人の <b>4割</b>が電話番号の欄で止まっています<span class="cite">1</span>。</p>\n<table><tr><th></th><th>必須（いま）</th><th>任意にする</th></tr><tr><td>途中でやめる人</td><td>18%</td><td>≈ 11%</td></tr><tr><td>当日の連絡</td><td>電話 ✓</td><td>メール・SMS</td></tr><tr><td>入力の手間</td><td>4項目</td><td>3項目</td></tr></table>\n<p>最後まで予約できる割合は、だいたいこう見積もれます<span class="cite">2</span>。</p>\n<div class="math"><math display="block"><mi>p</mi><mo>=</mo><mfrac><msub><mi>n</mi><mtext>done</mtext></msub><msub><mi>n</mi><mtext>start</mtext></msub></mfrac><mo>≈</mo><mn>1</mn><mo>−</mo><mn>0.18</mn><mo>×</mo><mo>(</mo><mn>1</mn><mo>−</mo><mn>0.4</mn><mo>)</mo><mo>≈</mo><mn>0.89</mn></math></div>\n<p>確認メールに「遅れるときは ☎ 03-0000-0000 へ」と入れれば、お店の要望も満たせます 👍</p>\n<div class="ak-sources"><span>1 過去の予約（12月〜2月）</span><span>2 試作品の計測</span></div>'
      ],
      [
        "どう見え|見た目|直したら",
        '<p>こうなります。電話番号の欄が任意になって、代わりにメールが必須になります。</p><div class="ak-gen" data-title="ご予約" data-fields="Name|Date and time|Party size|+Email (required)|Phone (optional)" data-button="Reserve"></div>'
      ]
    ],
    promote: "電話番号は任意にして、メールを必須にして。",
    to_draft: false
  },
  itm_D12: {
    answers: [
      [
        "違い|くわしく",
        "<p>手間と、あとから広げやすいかで違います。</p><table><tr><th></th><th>A リンク</th><th>B アカウント</th><th>C 書き出し</th></tr><tr><td>かかる日数</td><td>1週間</td><td>3週間</td><td>2日</td></tr><tr><td>相手の手間</td><td>なし</td><td>登録が要る</td><td>なし</td></tr><tr><td>あとで広げる</td><td>◯</td><td>◎</td><td>△</td></tr></table>"
      ],
      ["あなた|どれ|おすすめ", "A です。1週間で使い始められて、あとから B に広げられます。"]
    ],
    promote: "A でいく。リンクの有効期限は30日にして。",
    to_draft: false
  }
};
