(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.ScoutI18n = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Entry's UI languages. t(key, vars, fallback) gives the text in the chosen
  // language, falling back to English, then to `fallback`, then to the key.
  // The choice is kept in localStorage 'scoutboard.lang': 'auto' (the default: the
  // Windows language when Entry has it, else English) or a language code.
  // Agent, map, weapon and rank names stay in English, as the game shows them in
  // most of these languages' esports coverage; VALORANT's own terms follow Riot's
  // localisation where known (e.g. "Mercado nocturno", "ナイトマーケット", "야시장").
  // Elements with data-i18n="key" get their text set; data-i18n-label sets aria-label,
  // data-i18n-title sets title. Plain data: nothing here runs on a timer.

  const CODES = ['en', 'es', 'pt-BR', 'fr', 'de', 'ja', 'ko', 'tr'];
  const NAMES = { en: 'English', es: 'Español', 'pt-BR': 'Português (Brasil)', fr: 'Français', de: 'Deutsch', ja: '日本語', ko: '한국어', tr: 'Türkçe' };
  const STORE_KEY = 'scoutboard.lang';

  // key: [en, es, pt-BR, fr, de, ja, ko, tr]
  const S = {
    // sidebar
    'nav.sections': ['Sections', 'Secciones', 'Seções', 'Sections', 'Bereiche', 'セクション', '섹션', 'Bölümler'],
    'navg.play': ['Play', 'Jugar', 'Jogar', 'Jouer', 'Spielen', 'プレイ', '플레이', 'Oyna'],
    'navg.review': ['Review', 'Análisis', 'Análise', 'Analyse', 'Analyse', '振り返り', '리뷰', 'İnceleme'],
    'navg.practice': ['Practice', 'Práctica', 'Treino', 'Entraînement', 'Training', '練習', '연습', 'Antrenman'],
    'navg.account': ['Account', 'Cuenta', 'Conta', 'Compte', 'Konto', 'アカウント', '계정', 'Hesap'],
    'navg.tools': ['Tools', 'Herramientas', 'Ferramentas', 'Outils', 'Werkzeuge', 'ツール', '도구', 'Araçlar'],
    'nav.live': ['Live match', 'Partida en directo', 'Partida ao vivo', 'Match en direct', 'Live-Match', 'ライブマッチ', '실시간 매치', 'Canlı maç'],
    'nav.games': ['Matches', 'Partidas', 'Partidas', 'Matchs', 'Matches', 'マッチ', '매치', 'Maçlar'],
    'nav.ranked': ['Ranked history', 'Historial competitivo', 'Histórico competitivo', 'Historique compétitif', 'Gewertet-Verlauf', 'コンペティティブ履歴', '경쟁전 기록', 'Rekabet geçmişi'],
    'nav.dodgelog': ['Dodge log', 'Registro de abandonos', 'Registro de dodges', 'Journal des esquives', 'Dodge-Protokoll', 'ドッジ記録', '닷지 기록', 'Dodge kaydı'],
    'nav.replays': ['Replays', 'Repeticiones', 'Replays', 'Replays', 'Wiederholungen', 'リプレイ', '리플레이', 'Tekrarlar'],
    'nav.board': ['Strategy board', 'Pizarra táctica', 'Quadro de estratégia', 'Tableau stratégique', 'Taktikbrett', '作戦ボード', '전략 보드', 'Strateji tahtası'],
    'nav.reaction': ['Reaction test', 'Test de reacción', 'Teste de reação', 'Test de réaction', 'Reaktionstest', '反応テスト', '반응 속도 테스트', 'Tepki testi'],
    'nav.crosshair': ['Crosshair', 'Mira', 'Mira', 'Réticule', 'Fadenkreuz', 'クロスヘア', '조준선', 'Nişangâh'],
    'nav.aimroutines': ['Aim routines', 'Rutinas de puntería', 'Rotinas de mira', 'Routines de visée', 'Aim-Routinen', 'エイム練習ルーティン', '에임 루틴', 'Nişan rutinleri'],
    'aim.howTo': ['How to add a playlist', 'Cómo añadir una lista', 'Como adicionar uma playlist', 'Ajouter une playlist', 'So fügst du eine Playlist hinzu', 'プレイリストの追加方法', '플레이리스트 추가 방법', 'Oynatma listesi nasıl eklenir'],
    'aim.search': ['Search player, team or code', 'Buscar jugador, equipo o código', 'Buscar jogador, time ou código', 'Chercher un joueur, une équipe ou un code', 'Spieler, Team oder Code suchen', '選手、チーム、コードを検索', '선수, 팀 또는 코드 검색', 'Oyuncu, takım veya kod ara'],
    'aim.allTeams': ['All teams', 'Todos los equipos', 'Todos os times', 'Toutes les équipes', 'Alle Teams', 'すべてのチーム', '모든 팀', 'Tüm takımlar'],
    'aim.allCountries': ['All countries', 'Todos los países', 'Todos os países', 'Tous les pays', 'Alle Länder', 'すべての国', '모든 국가', 'Tüm ülkeler'],
    'aim.empty': ['No players match', 'Ningún jugador coincide', 'Nenhum jogador encontrado', 'Aucun joueur ne correspond', 'Keine passenden Spieler', '該当する選手はいません', '일치하는 선수가 없습니다', 'Eşleşen oyuncu yok'],
    'nav.accounts': ['Accounts', 'Cuentas', 'Contas', 'Comptes', 'Konten', 'アカウント', '계정', 'Hesaplar'],
    'nav.friends': ['Friends', 'Amigos', 'Amigos', 'Amis', 'Freunde', 'フレンド', '친구', 'Arkadaşlar'],
    'nav.store': ['Store', 'Tienda', 'Loja', 'Boutique', 'Shop', 'ストア', '상점', 'Mağaza'],
    'nav.sync': ['Settings sync', 'Sincronizar ajustes', 'Sincronizar config.', 'Synchro paramètres', 'Einstellungs-Sync', '設定の同期', '설정 동기화', 'Ayar eşitleme'],
    'nav.autopause': ['Auto-pause', 'Pausa automática', 'Pausa automática', 'Pause auto', 'Auto-Pause', '自動一時停止', '자동 일시정지', 'Otomatik duraklat'],
    'nav.feedback': ['Feedback', 'Comentarios', 'Feedback', 'Avis', 'Feedback', 'フィードバック', '피드백', 'Geri bildirim'],
    'nav.settings': ['Settings', 'Ajustes', 'Configurações', 'Paramètres', 'Einstellungen', '設定', '설정', 'Ayarlar'],
    'nav.nightMarket': ['Night Market', 'Mercado nocturno', 'Mercado Noturno', 'Marché nocturne', 'Nachtmarkt', 'ナイトマーケット', '야시장', 'Gece Pazarı'],

    // connection
    'conn.off': ['VALORANT not running', 'VALORANT no está abierto', 'VALORANT não está aberto', 'VALORANT n’est pas lancé', 'VALORANT läuft nicht', 'VALORANTは起動していません', 'VALORANT 실행 중 아님', 'VALORANT çalışmıyor'],
    'conn.connected': ['Connected', 'Conectado', 'Conectado', 'Connecté', 'Verbunden', '接続済み', '연결됨', 'Bağlandı'],
    'conn.clientOnly': ['Riot Client only', 'Solo Riot Client', 'Só o Riot Client', 'Riot Client seul', 'Nur Riot Client', 'Riotクライアントのみ', 'Riot 클라이언트만', 'Yalnızca Riot Client'],
    'conn.waiting': ['Waiting for VALORANT', 'Esperando a VALORANT', 'Aguardando o VALORANT', 'En attente de VALORANT', 'Warte auf VALORANT', 'VALORANTを待っています', 'VALORANT 대기 중', 'VALORANT bekleniyor'],
    'conn.trouble': ['Having trouble', 'Hay un problema', 'Com problemas', 'Un problème est survenu', 'Es gibt Probleme', '問題が発生しています', '문제가 있습니다', 'Bir sorun var'],

    // top bar
    'top.level': ['Level {n}', 'Nivel {n}', 'Nível {n}', 'Niveau {n}', 'Level {n}', 'レベル {n}', '레벨 {n}', 'Seviye {n}'],
    'top.levelTitle': ['Account level', 'Nivel de cuenta', 'Nível da conta', 'Niveau du compte', 'Kontolevel', 'アカウントレベル', '계정 레벨', 'Hesap seviyesi'],
    'top.rrOf': ['{rr} of 100 rating', '{rr} de 100 RR', '{rr} de 100 RR', '{rr} sur 100 RR', '{rr} von 100 RR', '{rr} / 100 RR', '{rr} / 100 RR', '{rr} / 100 RR'],
    'top.session': ['Session', 'Sesión', 'Sessão', 'Session', 'Sitzung', 'セッション', '세션', 'Oturum'],
    'top.sessionTitle': ['Ranked wins and losses in the last 6 hours', 'Victorias y derrotas competitivas de las últimas 6 horas', 'Vitórias e derrotas competitivas nas últimas 6 horas', 'Victoires et défaites compétitives des 6 dernières heures', 'Gewertete Siege und Niederlagen der letzten 6 Stunden', '過去6時間のコンペティティブの勝敗', '최근 6시간 경쟁전 승패', 'Son 6 saatteki rekabetçi galibiyet ve mağlubiyetler'],
    'top.vpTitle': ['VALORANT Points in your wallet', 'VALORANT Points en tu cartera', 'VALORANT Points na sua carteira', 'VALORANT Points dans votre portefeuille', 'VALORANT Points in deiner Geldbörse', 'ウォレットのVALORANTポイント', '지갑의 VALORANT 포인트', 'Cüzdanındaki VALORANT Puanları'],
    'top.storeResets': ['Store resets', 'La tienda se renueva', 'A loja renova', 'Boutique renouvelée dans', 'Shop-Reset', 'ストア更新まで', '상점 초기화', 'Mağaza yenilenmesi'],
    'top.storeResetsTitle': ['Time until the daily store resets', 'Tiempo hasta que se renueve la tienda diaria', 'Tempo até a loja diária renovar', 'Temps avant le renouvellement de la boutique du jour', 'Zeit bis zum täglichen Shop-Reset', 'デイリーストアの更新までの時間', '일일 상점 초기화까지 남은 시간', 'Günlük mağazanın yenilenmesine kalan süre'],
    'top.gameMode': ['Game mode', 'Modo juego', 'Modo jogo', 'Mode jeu', 'Spielmodus', 'ゲームモード', '게임 모드', 'Oyun modu'],
    'top.gameModeTitle': ['Game mode: background work is paused until the match ends', 'Modo juego: el trabajo en segundo plano se pausa hasta que acabe la partida', 'Modo jogo: o trabalho em segundo plano fica pausado até a partida acabar', 'Mode jeu : les tâches de fond sont en pause jusqu’à la fin du match', 'Spielmodus: Hintergrundarbeit pausiert bis zum Matchende', 'ゲームモード：マッチ終了までバックグラウンド処理を停止', '게임 모드: 매치가 끝날 때까지 백그라운드 작업 일시정지', 'Oyun modu: maç bitene kadar arka plan işleri duraklatıldı'],
    'top.notConnected': ['Not connected', 'Sin conexión', 'Não conectado', 'Non connecté', 'Nicht verbunden', '未接続', '연결되지 않음', 'Bağlı değil'],
    'top.view': ['View', 'Ver', 'Ver', 'Voir', 'Ansehen', '表示', '보기', 'Görüntüle'],

    // settings
    'set.title': ['Settings', 'Ajustes', 'Configurações', 'Paramètres', 'Einstellungen', '設定', '설정', 'Ayarlar'],
    'set.close': ['Close settings', 'Cerrar ajustes', 'Fechar configurações', 'Fermer les paramètres', 'Einstellungen schließen', '設定を閉じる', '설정 닫기', 'Ayarları kapat'],
    'set.appearance': ['Appearance', 'Apariencia', 'Aparência', 'Apparence', 'Darstellung', '外観', '화면', 'Görünüm'],
    'set.light': ['Light', 'Claro', 'Claro', 'Clair', 'Hell', 'ライト', '라이트', 'Açık'],
    'set.dark': ['Dark', 'Oscuro', 'Escuro', 'Sombre', 'Dunkel', 'ダーク', '다크', 'Koyu'],
    'set.system': ['Match Windows', 'Igual que Windows', 'Igual ao Windows', 'Comme Windows', 'Wie Windows', 'Windowsに合わせる', 'Windows와 같게', 'Windows ile aynı'],
    'set.themeNote': ['Match Windows follows the light or dark mode you picked in Windows.', '“Igual que Windows” sigue el modo claro u oscuro que elegiste en Windows.', '“Igual ao Windows” segue o modo claro ou escuro escolhido no Windows.', '« Comme Windows » suit le mode clair ou sombre choisi dans Windows.', '„Wie Windows“ folgt dem hellen oder dunklen Modus von Windows.', '「Windowsに合わせる」はWindowsのライト／ダークモードに従います。', '“Windows와 같게”는 Windows에서 고른 라이트/다크 모드를 따릅니다.', '“Windows ile aynı”, Windows’ta seçtiğin açık veya koyu modu izler.'],
    'set.language': ['Language', 'Idioma', 'Idioma', 'Langue', 'Sprache', '言語', '언어', 'Dil'],
    'set.languageNote': ['Agent, map and weapon names stay as the game shows them. Some pages are still in English.', 'Los nombres de agentes, mapas y armas se muestran como en el juego. Algunas páginas siguen en inglés.', 'Nomes de agentes, mapas e armas ficam como no jogo. Algumas páginas ainda estão em inglês.', 'Les noms des agents, cartes et armes restent comme dans le jeu. Certaines pages sont encore en anglais.', 'Agenten-, Karten- und Waffennamen bleiben wie im Spiel. Einige Seiten sind noch auf Englisch.', 'エージェント・マップ・武器の名前はゲームと同じ表記です。一部のページはまだ英語です。', '요원, 맵, 무기 이름은 게임 표기를 따릅니다. 일부 페이지는 아직 영어입니다.', 'Ajan, harita ve silah adları oyundaki gibi kalır. Bazı sayfalar hâlâ İngilizce.'],
    'set.closeToTray': ['Close to tray', 'Cerrar a la bandeja', 'Fechar para a bandeja', 'Fermer dans la zone de notification', 'In den Infobereich schließen', '閉じるとトレイに格納', '닫으면 트레이로', 'Kapatınca tepsiye küçült'],
    'tray.note': ['Entry is still running in the tray.', 'Entry sigue abierto en la bandeja.', 'O Entry continua aberto na bandeja.', 'Entry tourne toujours dans la zone de notification.', 'Entry läuft weiter im Infobereich.', 'Entry はトレイで動作中です。', 'Entry가 트레이에서 계속 실행 중입니다.', 'Entry tepside çalışmaya devam ediyor.'],
    'set.tabs': ['Tabs', 'Pestañas', 'Abas', 'Onglets', 'Tabs', 'タブ', '탭', 'Sekmeler'],
    'set.tabsNote': ['A tab that’s off leaves the sidebar, isn’t loaded and does nothing in the background. Changes apply straight away. Live match is always on.', 'Una pestaña desactivada sale de la barra lateral, no se carga y no hace nada en segundo plano. Los cambios se aplican al momento. Partida en directo siempre está activa.', 'Uma aba desativada sai da barra lateral, não é carregada e não faz nada em segundo plano. As mudanças valem na hora. Partida ao vivo fica sempre ativa.', 'Un onglet désactivé quitte la barre latérale, n’est pas chargé et ne fait rien en arrière-plan. Les changements s’appliquent tout de suite. Match en direct reste toujours actif.', 'Ein ausgeschalteter Tab verschwindet aus der Seitenleiste, wird nicht geladen und tut im Hintergrund nichts. Änderungen gelten sofort. Live-Match ist immer an.', 'オフにしたタブはサイドバーから消え、読み込まれず、バックグラウンドでも動きません。変更はすぐに反映されます。ライブマッチは常にオンです。', '끈 탭은 사이드바에서 사라지고 불러오지 않으며 백그라운드에서도 동작하지 않습니다. 변경은 바로 적용됩니다. 실시간 매치는 항상 켜져 있습니다.', 'Kapalı bir sekme kenar çubuğundan kalkar, yüklenmez ve arka planda bir şey yapmaz. Değişiklikler hemen uygulanır. Canlı maç her zaman açıktır.'],
    'set.matchFound': ['Match found', 'Partida encontrada', 'Partida encontrada', 'Match trouvé', 'Match gefunden', 'マッチが見つかりました', '매치 찾음', 'Maç bulundu'],
    'set.tabIn': ['Bring Entry to the front when a match is found', 'Traer Entry al frente al encontrar partida', 'Trazer o Entry para a frente quando achar partida', 'Mettre Entry au premier plan quand un match est trouvé', 'Entry in den Vordergrund holen, wenn ein Match gefunden wird', 'マッチが見つかったらEntryを前面に表示する', '매치를 찾으면 Entry를 앞으로 가져오기', 'Maç bulununca Entry’u öne getir'],
    'set.offDefault': ['Off by default.', 'Desactivado por defecto.', 'Desativado por padrão.', 'Désactivé par défaut.', 'Standardmäßig aus.', '既定ではオフです。', '기본값은 꺼짐입니다.', 'Varsayılan olarak kapalı.'],
    'set.liveMatch': ['Live match', 'Partida en vivo', 'Partida ao vivo', 'Match en direct', 'Live-Match', 'ライブマッチ', '실시간 매치', 'Canlı maç'],
    'set.rushShow': ['Show Neon Rush in Live match', 'Mostrar Neon Rush en Partida en vivo', 'Mostrar Neon Rush na Partida ao vivo', 'Afficher Neon Rush dans Match en direct', 'Neon Rush im Live-Match zeigen', 'ライブマッチにNeon Rushを表示', '실시간 매치에 Neon Rush 표시', 'Canlı maçta Neon Rush’ı göster'],
    'set.rushKeep': ['Keep Neon Rush open in agent select', 'Mantener Neon Rush abierto en la selección de agentes', 'Manter o Neon Rush aberto na seleção de agentes', 'Garder Neon Rush ouvert pendant la sélection des agents', 'Neon Rush in der Agentenauswahl offen lassen', 'エージェント選択中もNeon Rushを開いたままにする', '요원 선택 중에도 Neon Rush 열어 두기', 'Ajan seçiminde Neon Rush açık kalsın'],
    'set.rushQueue': ['Open Neon Rush when you start queueing', 'Abrir Neon Rush al entrar en cola', 'Abrir o Neon Rush ao entrar na fila', 'Ouvrir Neon Rush quand vous lancez la file', 'Neon Rush beim Start der Warteschlange öffnen', 'キューを開始したらNeon Rushを開く', '대기열을 시작하면 Neon Rush 열기', 'Sıraya girince Neon Rush’ı aç'],
    'set.rushNote': ['Neon Rush is the game from Reaction test. It never stays open once a match loads. The last two are off by default.', 'Neon Rush es el juego de Test de reacción. Nunca sigue abierto cuando carga la partida. Las dos últimas opciones están desactivadas por defecto.', 'O Neon Rush é o jogo do Teste de reação. Ele nunca fica aberto quando a partida carrega. As duas últimas opções vêm desligadas.', 'Neon Rush est le jeu du Test de réaction. Il ne reste jamais ouvert une fois le match chargé. Les deux dernières options sont désactivées par défaut.', 'Neon Rush ist das Spiel aus dem Reaktionstest. Sobald das Match lädt, schließt es sich immer. Die letzten beiden sind standardmäßig aus.', 'Neon Rushは反応テストのゲームです。マッチが読み込まれると必ず閉じます。下の2つは初期設定でオフです。', 'Neon Rush는 반응 속도 테스트의 게임입니다. 매치가 로드되면 항상 닫힙니다. 아래 두 옵션은 기본적으로 꺼져 있습니다.', 'Neon Rush, Tepki testindeki oyundur. Maç yüklenince her zaman kapanır. Son ikisi varsayılan olarak kapalıdır.'],
    'live.rushPlay': ['Play Neon Rush', 'Jugar Neon Rush', 'Jogar Neon Rush', 'Jouer à Neon Rush', 'Neon Rush spielen', 'Neon Rushをプレイ', 'Neon Rush 플레이', 'Neon Rush oyna'],
    'live.rushClose': ['Close', 'Cerrar', 'Fechar', 'Fermer', 'Schließen', '閉じる', '닫기', 'Kapat'],
    'live.rushWait': ['Something to play while you wait. It closes when the match loads.', 'Algo para jugar mientras esperas. Se cierra cuando carga la partida.', 'Algo para jogar enquanto espera. Fecha quando a partida carrega.', 'De quoi jouer en attendant. Il se ferme quand le match se charge.', 'Etwas zum Spielen, während du wartest. Schließt sich, wenn das Match lädt.', '待ち時間に遊べます。マッチが読み込まれると閉じます。', '기다리는 동안 즐겨 보세요. 매치가 로드되면 닫힙니다.', 'Beklerken oynayacak bir şey. Maç yüklenince kapanır.'],
    'live.rushPregame': ['Stays open in agent select; closes when the match loads.', 'Sigue abierto en la selección de agentes; se cierra cuando carga la partida.', 'Fica aberto na seleção de agentes; fecha quando a partida carrega.', 'Reste ouvert pendant la sélection ; se ferme quand le match se charge.', 'Bleibt in der Agentenauswahl offen; schließt sich, wenn das Match lädt.', 'エージェント選択中は開いたまま。マッチが読み込まれると閉じます。', '요원 선택 중에는 열려 있고, 매치가 로드되면 닫힙니다.', 'Ajan seçiminde açık kalır; maç yüklenince kapanır.'],
    'live.rushUntilMatch': ['Closes when the match loads.', 'Se cierra cuando carga la partida.', 'Fecha quando a partida carrega.', 'Se ferme quand le match se charge.', 'Schließt sich, wenn das Match lädt.', 'マッチが読み込まれると閉じます。', '매치가 로드되면 닫힙니다.', 'Maç yüklenince kapanır.'],
    'live.rushUntilSelect': ['Closes when agent select starts.', 'Se cierra al empezar la selección de agentes.', 'Fecha quando a seleção de agentes começa.', 'Se ferme au début de la sélection des agents.', 'Schließt sich, wenn die Agentenauswahl beginnt.', 'エージェント選択が始まると閉じます。', '요원 선택이 시작되면 닫힙니다.', 'Ajan seçimi başlayınca kapanır.'],
    'set.agentSelect': ['Agent select', 'Selección de agentes', 'Seleção de agentes', 'Sélection des agents', 'Agentenauswahl', 'エージェント選択', '요원 선택', 'Ajan seçimi'],
    'set.dodge': ['Show the Dodge button in agent select', 'Mostrar el botón de abandonar en la selección de agentes', 'Mostrar o botão de dodge na seleção de agentes', 'Afficher le bouton d’esquive en sélection des agents', 'Dodge-Knopf in der Agentenauswahl zeigen', 'エージェント選択でドッジボタンを表示', '요원 선택에서 닷지 버튼 표시', 'Ajan seçiminde Dodge düğmesini göster'],
    'set.discord': ['Discord status', 'Estado de Discord', 'Status do Discord', 'Statut Discord', 'Discord-Status', 'Discordステータス', 'Discord 상태', 'Discord durumu'],
    'set.discordOn': ['Show my status on Discord', 'Mostrar mi estado en Discord', 'Mostrar meu status no Discord', 'Afficher mon statut sur Discord', 'Meinen Status auf Discord zeigen', 'Discordにステータスを表示', 'Discord에 내 상태 표시', 'Durumumu Discord’da göster'],
    'set.showRank': ['Show my rank', 'Mostrar mi rango', 'Mostrar meu elo', 'Afficher mon rang', 'Meinen Rang zeigen', '自分のランクを表示', '내 티어 표시', 'Rütbemi göster'],
    'set.showMatch': ['Show what I’m doing', 'Mostrar lo que estoy haciendo', 'Mostrar o que estou fazendo', 'Afficher ce que je fais', 'Zeigen, was ich mache', '何をしているか表示', '내가 하는 일 표시', 'Ne yaptığımı göster'],
    'set.test': ['Test', 'Probar', 'Testar', 'Tester', 'Testen', 'テスト', '테스트', 'Dene'],
    'set.startup': ['Startup', 'Inicio', 'Inicialização', 'Démarrage', 'Autostart', '起動', '시작', 'Başlangıç'],
    'set.startWin': ['Start Entry with Windows', 'Iniciar Entry con Windows', 'Iniciar o Entry com o Windows', 'Lancer Entry avec Windows', 'Entry mit Windows starten', 'Windowsと一緒にEntryを起動', 'Windows 시작 시 Entry 실행', 'Entry’u Windows ile başlat'],
    'set.startMin': ['Start minimised', 'Iniciar minimizado', 'Iniciar minimizado', 'Démarrer réduit', 'Minimiert starten', '最小化して起動', '최소화 상태로 시작', 'Simge durumunda başlat'],
    'set.updates': ['Updates', 'Actualizaciones', 'Atualizações', 'Mises à jour', 'Updates', 'アップデート', '업데이트', 'Güncellemeler'],
    'set.updatesCheck': ['Check for updates when Entry opens', 'Buscar actualizaciones al abrir Entry', 'Procurar atualizações ao abrir o Entry', 'Chercher des mises à jour à l’ouverture', 'Beim Öffnen nach Updates suchen', '起動時にアップデートを確認', 'Entry를 열 때 업데이트 확인', 'Entry açılınca güncellemeleri denetle'],
    'set.version': ['You have Entry {v}.', 'Tienes Entry {v}.', 'Você tem o Entry {v}.', 'Vous avez Entry {v}.', 'Du hast Entry {v}.', 'Entry {v} を使用中です。', 'Entry {v}을(를) 사용 중입니다.', 'Entry {v} kullanıyorsun.'],

    // page titles and headings
    'page.yourTeam': ['Your team', 'Tu equipo', 'Seu time', 'Votre équipe', 'Dein Team', '味方チーム', '우리 팀', 'Takımın'],
    'page.enemyTeam': ['Enemy team', 'Equipo enemigo', 'Time inimigo', 'Équipe ennemie', 'Gegnerteam', '敵チーム', '적 팀', 'Rakip takım'],
    'page.inLobby': ['In the lobby', 'En el lobby', 'No lobby', 'Dans le salon', 'In der Lobby', 'ロビー', '로비', 'Lobide'],
    'page.inQueue': ['In queue', 'En cola', 'Na fila', 'En file d’attente', 'In der Warteschlange', 'キュー中', '대기열 중', 'Sırada'],
    'page.inMatch': ['In match', 'En partida', 'Em partida', 'En match', 'Im Match', 'マッチ中', '매치 중', 'Maçta'],
    'page.noQueue': ['No queue picked', 'Sin cola elegida', 'Nenhuma fila escolhida', 'Aucune file choisie', 'Keine Warteschlange gewählt', 'キュー未選択', '선택한 대기열 없음', 'Sıra seçilmedi'],
    'page.unknownMap': ['Unknown map', 'Mapa desconocido', 'Mapa desconhecido', 'Carte inconnue', 'Unbekannte Karte', '不明なマップ', '알 수 없는 맵', 'Bilinmeyen harita'],
    'page.waitingTitle': ['Waiting for VALORANT', 'Esperando a VALORANT', 'Aguardando o VALORANT', 'En attente de VALORANT', 'Warte auf VALORANT', 'VALORANTを待っています', 'VALORANT 대기 중', 'VALORANT bekleniyor'],
    'page.wrongTitle': ['Something went wrong', 'Algo salió mal', 'Algo deu errado', 'Un problème est survenu', 'Etwas ist schiefgelaufen', '問題が発生しました', '문제가 발생했습니다', 'Bir şeyler ters gitti'],
    'page.needsGame': ['Live match needs the game', 'Partida en directo necesita el juego', 'A partida ao vivo precisa do jogo', 'Match en direct a besoin du jeu', 'Live-Match braucht das Spiel', 'ライブマッチにはゲームが必要です', '실시간 매치는 게임이 필요합니다', 'Canlı maç için oyun gerekli'],
    'page.needsGameBody': ['VALORANT isn’t running. Your store, matches and friends still work from the Riot Client.', 'VALORANT no está abierto. La tienda, las partidas y los amigos siguen funcionando desde el Riot Client.', 'O VALORANT não está aberto. Loja, partidas e amigos continuam funcionando pelo Riot Client.', 'VALORANT n’est pas lancé. La boutique, les matchs et les amis fonctionnent toujours via le Riot Client.', 'VALORANT läuft nicht. Shop, Matches und Freunde funktionieren weiter über den Riot Client.', 'VALORANTは起動していません。ストア、マッチ、フレンドはRiotクライアントから使えます。', 'VALORANT이 실행 중이 아닙니다. 상점, 매치, 친구는 Riot 클라이언트로 계속 볼 수 있습니다.', 'VALORANT çalışmıyor. Mağaza, maçlar ve arkadaşlar Riot Client üzerinden çalışmaya devam eder.'],
    'page.ranked': ['Ranked history', 'Historial competitivo', 'Histórico competitivo', 'Historique compétitif', 'Gewertet-Verlauf', 'コンペティティブ履歴', '경쟁전 기록', 'Rekabet geçmişi'],
    'page.matches': ['Matches', 'Partidas', 'Partidas', 'Matchs', 'Matches', 'マッチ', '매치', 'Maçlar'],
    'page.dailyOffers': ['Daily offers', 'Ofertas diarias', 'Ofertas diárias', 'Offres du jour', 'Tägliche Angebote', 'デイリーオファー', '일일 상품', 'Günlük teklifler'],
    'page.nightMarket': ['Night Market', 'Mercado nocturno', 'Mercado Noturno', 'Marché nocturne', 'Nachtmarkt', 'ナイトマーケット', '야시장', 'Gece Pazarı'],
    'page.kcStore': ['Kingdom Credits store', 'Tienda de Créditos del Reino', 'Loja de Créditos do Reino', 'Boutique des Crédits du Royaume', 'Shop für Königreich-Credits', 'キングダムクレジットストア', '킹덤 크레딧 상점', 'Krallık Kredisi mağazası'],
    'page.wallet': ['Wallet', 'Cartera', 'Carteira', 'Portefeuille', 'Geldbörse', 'ウォレット', '지갑', 'Cüzdan'],
    'page.dodgelog': ['Dodge log', 'Registro de abandonos', 'Registro de dodges', 'Journal des esquives', 'Dodge-Protokoll', 'ドッジ記録', '닷지 기록', 'Dodge kaydı'],
    'page.dodgesRemakes': ['Dodges and remakes', 'Abandonos y repeticiones', 'Dodges e remakes', 'Esquives et remakes', 'Dodges und Remakes', 'ドッジとリメイク', '닷지와 리메이크', 'Dodge’lar ve yeniden kurulumlar'],
    'page.friends': ['Friends', 'Amigos', 'Amigos', 'Amis', 'Freunde', 'フレンド', '친구', 'Arkadaşlar'],
    'page.recentMatches': ['Recent matches', 'Partidas recientes', 'Partidas recentes', 'Matchs récents', 'Letzte Matches', '最近のマッチ', '최근 매치', 'Son maçlar'],
    'page.compForm': ['Competitive form', 'Forma competitiva', 'Desempenho competitivo', 'Forme en compétitif', 'Gewertet-Form', 'コンペティティブの調子', '경쟁전 폼', 'Rekabet formu'],
  };

  const STRINGS = {};
  CODES.forEach((code, i) => {
    STRINGS[code] = {};
    for (const [k, v] of Object.entries(S)) STRINGS[code][k] = v[i];
  });

  /** The best supported language for a list of locale tags (navigator.languages), else 'en'. */
  function pick(tags) {
    for (const raw of Array.isArray(tags) ? tags : [tags]) {
      if (typeof raw !== 'string' || !raw) continue;
      const tag = raw.replace('_', '-').toLowerCase();
      const base = tag.split('-')[0];
      if (base === 'pt') return 'pt-BR'; // Portuguese: the Brazilian translation is the one there is
      const hit = CODES.find((c) => c.toLowerCase() === base);
      if (hit) return hit;
    }
    return 'en';
  }
  /** A saved choice to a language: 'auto' (or anything unknown) means the system's. */
  function resolve(choice, systemTags) {
    if (CODES.includes(choice)) return choice;
    return pick(systemTags);
  }

  let lang = 'en';
  let choice = 'auto';

  function format(str, vars) {
    if (!vars) return str;
    return str.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
  }
  /** Text for `key` in the current language (English, then `fallback`, then the key). */
  function t(key, vars, fallback) {
    const own = STRINGS[lang] && STRINGS[lang][key];
    const s = own != null ? own : STRINGS.en[key] != null ? STRINGS.en[key] : fallback != null ? fallback : key;
    return format(String(s), vars);
  }

  /** Set the text of an element, keeping any child elements (badges, timers) in place. */
  function setText(el, text) {
    if (!el.children.length) {
      if (el.textContent !== text) el.textContent = text;
      return;
    }
    const node = [...el.childNodes].find((n) => n.nodeType === 3 && n.data.trim());
    if (node) node.data = text;
    else el.insertBefore(el.ownerDocument.createTextNode(text), el.firstChild);
  }
  /** Translate every marked element under `root`. */
  function apply(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    for (const el of root.querySelectorAll('[data-i18n]')) setText(el, t(el.dataset.i18n));
    for (const el of root.querySelectorAll('[data-i18n-label]')) el.setAttribute('aria-label', t(el.dataset.i18nLabel));
    for (const el of root.querySelectorAll('[data-i18n-title]')) el.setAttribute('title', t(el.dataset.i18nTitle));
  }

  function systemTags() {
    try {
      return navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
    } catch {
      return [];
    }
  }
  /** Change the language ('auto' or a code), keep the choice, and re-label the page. */
  function setLang(next) {
    choice = CODES.includes(next) ? next : 'auto';
    lang = resolve(choice, systemTags());
    try {
      localStorage.setItem(STORE_KEY, choice);
    } catch {
      /* not kept */
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
      apply(document);
      try {
        window.dispatchEvent(new CustomEvent('scout:lang', { detail: { lang } }));
      } catch {
        /* listeners are a nicety */
      }
    }
    return lang;
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    try {
      choice = localStorage.getItem(STORE_KEY) || 'auto';
    } catch {
      choice = 'auto';
    }
    lang = resolve(choice, systemTags());
    document.documentElement.lang = lang;
    const first = () => apply(document);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', first, { once: true });
    else first();
  }

  return {
    CODES,
    NAMES,
    STRINGS,
    t,
    pick,
    resolve,
    format,
    apply,
    setLang,
    lang: () => lang,
    choice: () => choice,
  };
});
