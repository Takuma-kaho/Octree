// Inbox：タブ・絞り込み・行・Sort and view・完了と非表示
// [English, 日本語, 简体中文, 繁體中文, 한국어, Español, Português, Français, Deutsch]
import type { StringRow } from "./row";

export const INBOX: readonly StringRow[] = [
  ["To decide", "判断待ち", "待决定", "待決定", "결정 대기", "Por decidir", "A decidir", "À décider", "Zu entscheiden"],
  ["In progress", "進行中", "进行中", "進行中", "진행 중", "En curso", "Em andamento", "En cours", "In Arbeit"],
  ["Filter by source", "来たところで絞り込む", "按来源筛选", "依來源篩選", "출처별 필터", "Filtrar por origen", "Filtrar por origem", "Filtrer par source", "Nach Quelle filtern"],
  ["{x} is disconnected", "{x} の接続が切れています", "{x} 已断开连接", "{x} 已中斷連線", "{x} 연결이 끊겼습니다", "{x} está desconectado", "{x} está desconectado", "{x} est déconnecté", "{x} ist getrennt"],
  ["New issues and reviews won’t come in until you reconnect.", "つなぎ直すまで、新しい Issue やレビューの依頼は届きません。", "重新连接之前，新的 Issue 和评审请求不会进来。", "重新連線之前，新的 Issue 和審查請求不會進來。", "다시 연결할 때까지 새 이슈와 리뷰 요청이 들어오지 않습니다.", "Hasta que reconectes, no llegarán issues ni revisiones nuevas.", "Até reconectar, novas issues e revisões não chegarão.", "Tant que vous ne reconnectez pas, les nouvelles issues et revues n’arriveront pas.", "Bis du neu verbindest, kommen keine neuen Issues und Reviews an."],
  ["Nothing new will come in until you reconnect.", "つなぎ直すまで、新しいものは届きません。", "重新连接之前，不会收到新内容。", "重新連線之前，不會收到新內容。", "다시 연결할 때까지 새 항목이 들어오지 않습니다.", "No llegará nada nuevo hasta que vuelvas a conectar.", "Nada novo chegará até você reconectar.", "Rien de nouveau n’arrivera avant la reconnexion.", "Bis zur neuen Verbindung kommt nichts Neues an."],
  ["Later", "あとで", "稍后", "稍後", "나중에", "Más tarde", "Mais tarde", "Plus tard", "Später"],
  ["Reconnect", "つなぎ直す", "重新连接", "重新連線", "다시 연결", "Reconectar", "Reconectar", "Reconnecter", "Neu verbinden"],
  ["Unread", "未読", "未读", "未讀", "읽지 않음", "No leído", "Não lido", "Non lu", "Ungelesen"],
  ["Priority", "優先度", "优先级", "優先順序", "우선순위", "Prioridad", "Prioridade", "Priorité", "Priorität"],
  ["Priority: {x}", "優先度：{x}", "优先级：{x}", "優先順序：{x}", "우선순위: {x}", "Prioridad: {x}", "Prioridade: {x}", "Priorité : {x}", "Priorität: {x}"],
  ["Urgent", "緊急", "紧急", "緊急", "긴급", "Urgente", "Urgente", "Urgent", "Dringend"],
  ["High", "高", "高", "高", "높음", "Alta", "Alta", "Haute", "Hoch"],
  ["Medium", "中", "中", "中", "보통", "Media", "Média", "Moyenne", "Mittel"],
  ["Low", "低", "低", "低", "낮음", "Baja", "Baixa", "Basse", "Niedrig"],
  ["Change priority", "優先度を変える", "更改优先级", "變更優先順序", "우선순위 변경", "Cambiar prioridad", "Alterar prioridade", "Changer la priorité", "Priorität ändern"],
  ["Change the same sender twice, and that becomes automatic", "同じ相手を2回変えると、次から自動でその優先度になります", "同一发件人更改两次后，会自动沿用该优先级", "同一寄件者變更兩次後，會自動沿用該優先順序", "같은 상대를 두 번 바꾸면 다음부터 자동으로 적용됩니다", "Si cambias dos veces al mismo remitente, será automático", "Mude duas vezes o mesmo remetente e passa a ser automático", "Changez deux fois le même expéditeur et ce sera automatique", "Zweimal beim selben Absender ändern, dann geht es automatisch"],
  ["From now on, {x} arrives as {y}", "{x}さんは、次から「{y}」で届きます", "今后，{x} 的内容将以“{y}”优先级送达", "今後，{x} 的內容將以「{y}」優先順序送達", "앞으로 {x} 님은 “{y}”(으)로 도착합니다", "Desde ahora, {x} llega como {y}", "A partir de agora, {x} chega como {y}", "Désormais, {x} arrive en {y}", "Ab jetzt kommt {x} als {y} an"],
  ["From now on, items from {x} arrive as {y}", "{x} からのものは、次から「{y}」で届きます", "今后，来自 {x} 的内容将以“{y}”优先级送达", "今後，來自 {x} 的內容將以「{y}」優先順序送達", "앞으로 {x}에서 온 항목은 “{y}”(으)로 도착합니다", "Desde ahora, lo que llega de {x} entra como {y}", "A partir de agora, o que vem de {x} chega como {y}", "Désormais, ce qui vient de {x} arrive en {y}", "Ab jetzt kommt alles von {x} als {y} an"],
  ["Add a reason to hide similar ones too", "書くと、次から似たものも隠します", "写下理由，以后也会隐藏类似内容", "寫下理由，之後也會隱藏類似內容", "이유를 쓰면 비슷한 항목도 숨깁니다", "Escribe un motivo y se ocultarán otros parecidos", "Escreva um motivo para ocultar outros parecidos", "Ajoutez une raison pour masquer aussi les similaires", "Mit Grund werden auch ähnliche ausgeblendet"],
  ["Move to project", "プロジェクトを移す", "移到项目", "移至專案", "프로젝트로 이동", "Mover a proyecto", "Mover para projeto", "Déplacer vers un projet", "In Projekt verschieben"],
  ["Moved to {x}", "{x} に移しました", "已移到 {x}", "已移至 {x}", "{x}(으)로 이동함", "Movido a {x}", "Movido para {x}", "Déplacé vers {x}", "Nach {x} verschoben"],
  ["Mark as unread", "未読にする", "标记为未读", "標示為未讀", "읽지 않음으로 표시", "Marcar como no leído", "Marcar como não lido", "Marquer comme non lu", "Als ungelesen markieren"],
  ["Open in {x}", "{x} で開く", "在 {x} 中打开", "在 {x} 中開啟", "{x}에서 열기", "Abrir en {x}", "Abrir no {x}", "Ouvrir dans {x}", "In {x} öffnen"],
  ["Opened in {x}", "{x} で開きました", "已在 {x} 中打开", "已在 {x} 中開啟", "{x}에서 열었습니다", "Abierto en {x}", "Aberto no {x}", "Ouvert dans {x}", "In {x} geöffnet"],
  ["Queued", "順番待ち", "排队中", "排隊中", "대기 중", "En cola", "Na fila", "En attente", "In Warteschlange"],
  ["Working", "作業中", "工作中", "工作中", "작업 중", "Trabajando", "Trabalhando", "En cours", "In Arbeit"],
  ["Ran in background", "裏で実行しました", "已在后台运行", "已在背景執行", "백그라운드에서 실행됨", "Se ejecutó en segundo plano", "Executado em segundo plano", "Exécuté en arrière-plan", "Im Hintergrund ausgeführt"],
  ["Replied", "返信しました", "已回复", "已回覆", "답장함", "Respondido", "Respondido", "Répondu", "Beantwortet"],
  ["Merged", "マージしました", "已合并", "已合併", "병합됨", "Fusionado", "Mesclado", "Fusionné", "Zusammengeführt"],
  ["Posted", "投稿しました", "已发布", "已發布", "게시됨", "Publicado", "Publicado", "Publié", "Veröffentlicht"],
  ["Marked done", "完了にしました", "已标记为完成", "已標記為完成", "완료로 표시함", "Marcado como hecho", "Marcado como concluído", "Marqué comme fait", "Als erledigt markiert"],
  ["Nothing to decide", "判断待ちはありません", "没有待决定的事项", "沒有待決定的事項", "결정할 항목이 없습니다", "Nada por decidir", "Nada a decidir", "Rien à décider", "Nichts zu entscheiden"],
  ["Nothing here", "ここには何もありません", "这里什么都没有", "這裡沒有任何項目", "여기에 아무것도 없습니다", "No hay nada aquí", "Nada aqui", "Rien ici", "Hier ist nichts"],
  ["No project", "プロジェクトなし", "无项目", "無專案", "프로젝트 없음", "Sin proyecto", "Sem projeto", "Aucun projet", "Kein Projekt"],

  // Sort and view
  ["Sort", "並べ方", "排序", "排序", "정렬", "Ordenar", "Ordenar", "Trier", "Sortieren"],
  ["Newest", "新しい順", "最新", "最新", "최신순", "Más recientes", "Mais recentes", "Plus récents", "Neueste"],
  ["Oldest", "古い順", "最早", "最舊", "오래된순", "Más antiguos", "Mais antigos", "Plus anciens", "Älteste"],
  ["Group", "まとめ方", "分组", "分組", "그룹", "Agrupar", "Agrupar", "Grouper", "Gruppieren"],
  ["Source", "来たところ", "来源", "來源", "출처", "Origen", "Origem", "Source", "Quelle"],
  ["Show FYI", "お知らせも出す", "显示通知类", "顯示通知類", "알림성 항목 표시", "Mostrar avisos", "Mostrar avisos", "Afficher les infos", "Hinweise anzeigen"],
  ["Reports that don’t need a decision", "判断がいらない報告も、一覧に出します", "无需决定的报告", "不需決定的報告", "결정이 필요 없는 보고", "Informes que no necesitan decisión", "Relatórios que não exigem decisão", "Rapports sans décision à prendre", "Berichte ohne Entscheidung"],

  // 完了・非表示
  ["Why didn’t this need you?", "なぜ要らなかった？", "为什么这件事不需要你？", "為什麼這件事不需要你？", "왜 직접 확인할 필요가 없었나요?", "¿Por qué no te necesitaba?", "Por que isso não precisava de você?", "Pourquoi cela ne vous concernait-il pas ?", "Warum brauchte das dich nicht?"],
  ["Hidden", "非表示にしました", "已隐藏", "已隱藏", "숨김", "Oculto", "Oculto", "Masqué", "Ausgeblendet"],
  ["rule learned", "次から似たものも隠します", "已学会规则", "已學會規則", "규칙을 학습함", "regla aprendida", "regra aprendida", "règle apprise", "Regel gelernt"],
  ["Sent to {x}", "{x} に送りました", "已发送给 {x}", "已傳送給 {x}", "{x}에게 보냄", "Enviado a {x}", "Enviado para {x}", "Envoyé à {x}", "An {x} gesendet"],
  ["Transcribing reply", "返事を書き起こし中", "正在转写回复", "正在轉寫回覆", "답장을 받아쓰는 중", "Transcribiendo respuesta", "Transcrevendo resposta", "Transcription de la réponse", "Antwort wird transkribiert"],
  ["Moved to In progress", "進行中に移しました", "已移至进行中", "已移至進行中", "진행 중으로 이동함", "Movido a En curso", "Movido para Em andamento", "Déplacé dans En cours", "Nach „In Arbeit“ verschoben"]
];
