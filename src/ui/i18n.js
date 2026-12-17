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
    // phone companion (Settings) and the phone app (src/phone-ui)
    'set.phone': ['Phone companion', 'Acompañante móvil', 'Companheiro no celular', 'Compagnon mobile', 'Handy-Begleiter', 'スマホ連携', '휴대폰 연동', 'Telefon eşlikçisi'],
    'set.phoneOn': ['Let my phone connect', 'Permitir que mi móvil se conecte', 'Permitir que meu celular se conecte', 'Autoriser mon téléphone à se connecter', 'Mein Handy verbinden lassen', 'スマホからの接続を許可', '내 휴대폰 연결 허용', 'Telefonumun bağlanmasına izin ver'],
    'set.phoneDesc': ['Open Entry on your phone over your home Wi-Fi: Live match, rank, matches, store, dodge log and friends. Read-only.', 'Abre Entry en tu móvil por el Wi-Fi de casa: partida en directo, rango, partidas, tienda, registro de abandonos y amigos. Solo lectura.', 'Abra o Entry no celular pelo Wi-Fi de casa: partida ao vivo, ranque, partidas, loja, registro de dodges e amigos. Somente leitura.', 'Ouvrez Entry sur votre téléphone via le Wi-Fi de la maison : match en direct, rang, matchs, boutique, journal des esquives et amis. Lecture seule.', 'Öffne Entry auf deinem Handy über dein WLAN zu Hause: Live-Match, Rang, Matches, Shop, Dodge-Protokoll und Freunde. Nur lesen.', '自宅のWi-Fi経由でスマホからEntryを開けます：ライブマッチ、ランク、マッチ、ストア、ドッジ記録、フレンド。閲覧のみ。', '집 Wi-Fi로 휴대폰에서 Entry를 엽니다: 실시간 매치, 랭크, 매치, 상점, 닷지 기록, 친구. 읽기 전용.', 'Entry’yi ev Wi-Fi’ın üzerinden telefonunda aç: canlı maç, rütbe, maçlar, mağaza, dodge kaydı ve arkadaşlar. Salt okunur.'],
    'set.phoneNoNet': ['This PC isn’t on a home network right now (no private network address). Connect to your Wi-Fi or router and turn this off and on again.', 'Este PC no está en una red doméstica ahora mismo (sin dirección de red privada). Conéctate a tu Wi-Fi o router y desactiva y vuelve a activar esto.', 'Este PC não está em uma rede doméstica agora (sem endereço de rede privada). Conecte-se ao Wi-Fi ou roteador e desligue e ligue isto de novo.', 'Ce PC n’est pas sur un réseau domestique pour l’instant (pas d’adresse privée). Connectez-vous à votre Wi-Fi ou box, puis désactivez et réactivez cette option.', 'Dieser PC ist gerade in keinem Heimnetz (keine private Netzwerkadresse). Verbinde dich mit WLAN oder Router und schalte dies aus und wieder ein.', 'このPCは現在ホームネットワークに接続されていません（プライベートアドレスなし）。Wi-Fiかルーターに接続し、オフにしてから再度オンにしてください。', '이 PC는 지금 홈 네트워크에 연결되어 있지 않습니다(사설 주소 없음). Wi-Fi 또는 공유기에 연결한 뒤 이 옵션을 껐다 켜세요.', 'Bu bilgisayar şu an bir ev ağında değil (özel ağ adresi yok). Wi-Fi’ına veya modemine bağlan, sonra bunu kapatıp yeniden aç.'],
    'set.phoneFail': ['Couldn’t start. Turn it off and on again.', 'No se pudo iniciar. Desactívalo y vuelve a activarlo.', 'Não foi possível iniciar. Desligue e ligue de novo.', 'Impossible de démarrer. Désactivez puis réactivez.', 'Konnte nicht starten. Schalte es aus und wieder ein.', '開始できませんでした。オフにしてから再度オンにしてください。', '시작하지 못했습니다. 껐다가 다시 켜세요.', 'Başlatılamadı. Kapatıp yeniden aç.'],
    'set.phoneAddr': ['Address on your network:', 'Dirección en tu red:', 'Endereço na sua rede:', 'Adresse sur votre réseau :', 'Adresse in deinem Netz:', 'ネットワーク上のアドレス：', '네트워크 주소:', 'Ağındaki adres:'],
    'set.phonePair': ['Pair a phone', 'Vincular un móvil', 'Parear um celular', 'Associer un téléphone', 'Handy koppeln', 'スマホをペアリング', '휴대폰 페어링', 'Telefon eşle'],
    'set.phoneScan': ['Scan with your phone’s camera', 'Escanéalo con la cámara del móvil', 'Escaneie com a câmera do celular', 'Scannez avec l’appareil photo du téléphone', 'Mit der Handykamera scannen', 'スマホのカメラでスキャン', '휴대폰 카메라로 스캔하세요', 'Telefonunun kamerasıyla tara'],
    'set.phoneScanBody': ['Your phone must be on the same Wi-Fi as this PC. Or open the address above on your phone and type this code:', 'Tu móvil debe estar en el mismo Wi-Fi que este PC. O abre la dirección de arriba en el móvil y escribe este código:', 'Seu celular precisa estar no mesmo Wi-Fi que este PC. Ou abra o endereço acima no celular e digite este código:', 'Votre téléphone doit être sur le même Wi-Fi que ce PC. Ou ouvrez l’adresse ci-dessus sur le téléphone et saisissez ce code :', 'Dein Handy muss im selben WLAN wie dieser PC sein. Oder öffne die Adresse oben auf dem Handy und gib diesen Code ein:', 'スマホはこのPCと同じWi-Fiに接続してください。または上のアドレスをスマホで開き、このコードを入力：', '휴대폰이 이 PC와 같은 Wi-Fi에 있어야 합니다. 또는 휴대폰에서 위 주소를 열고 이 코드를 입력하세요:', 'Telefonun bu bilgisayarla aynı Wi-Fi’da olmalı. Ya da yukarıdaki adresi telefonda açıp bu kodu yaz:'],
    'set.phoneCode': ['Pairing code {c}', 'Código de vinculación {c}', 'Código de pareamento {c}', 'Code d’association {c}', 'Kopplungscode {c}', 'ペアリングコード {c}', '페어링 코드 {c}', 'Eşleme kodu {c}'],
    'set.phoneLeft': ['This code works once, for {t}.', 'Este código sirve una vez, durante {t}.', 'Este código funciona uma vez, por {t}.', 'Ce code fonctionne une fois, pendant {t}.', 'Dieser Code gilt einmal, noch {t}.', 'このコードは1回だけ、あと{t}有効です。', '이 코드는 한 번만, {t} 동안 사용할 수 있습니다.', 'Bu kod bir kez, {t} boyunca geçerli.'],
    'set.phoneCancel': ['Cancel', 'Cancelar', 'Cancelar', 'Annuler', 'Abbrechen', 'キャンセル', '취소', 'İptal'],
    'set.phoneList': ['Paired phones', 'Móviles vinculados', 'Celulares pareados', 'Téléphones associés', 'Gekoppelte Handys', 'ペアリング済みのスマホ', '페어링된 휴대폰', 'Eşlenmiş telefonlar'],
    'set.phoneNone': ['No phones paired yet.', 'Aún no hay móviles vinculados.', 'Nenhum celular pareado ainda.', 'Aucun téléphone associé pour l’instant.', 'Noch keine Handys gekoppelt.', 'ペアリング済みのスマホはまだありません。', '아직 페어링된 휴대폰이 없습니다.', 'Henüz eşlenmiş telefon yok.'],
    'set.phonePaired': ['Paired {d}', 'Vinculado el {d}', 'Pareado em {d}', 'Associé le {d}', 'Gekoppelt am {d}', '{d}にペアリング', '{d} 페어링됨', '{d} tarihinde eşlendi'],
    'set.phoneUsed': ['last used {t}', 'último uso {t}', 'último uso {t}', 'dernière utilisation {t}', 'zuletzt genutzt {t}', '最終使用 {t}', '마지막 사용 {t}', 'son kullanım {t}'],
    'set.phoneRemove': ['Remove', 'Quitar', 'Remover', 'Retirer', 'Entfernen', '削除', '삭제', 'Kaldır'],
    'set.phoneQr': ['QR code for pairing your phone', 'Código QR para vincular tu móvil', 'QR code para parear seu celular', 'QR code pour associer votre téléphone', 'QR-Code zum Koppeln deines Handys', 'スマホをペアリングするQRコード', '휴대폰 페어링용 QR 코드', 'Telefonunu eşlemek için QR kod'],
    'set.phoneAbout': ['Off by default. Entry listens on this PC’s home network address only and answers only devices on your home network. Your phone never signs in to Riot: it shows what Entry on this PC shows, read-only. It can’t dodge or change settings, gets no passwords or account IDs, and hidden names stay hidden.', 'Desactivado por defecto. Entry solo escucha en la dirección de red doméstica de este PC y solo responde a dispositivos de tu red. Tu móvil nunca inicia sesión en Riot: muestra lo que muestra Entry en este PC, solo lectura. No puede abandonar ni cambiar ajustes, no recibe contraseñas ni IDs de cuenta, y los nombres ocultos siguen ocultos.', 'Desligado por padrão. O Entry escuta só no endereço da rede doméstica deste PC e responde só a dispositivos da sua rede. Seu celular nunca entra na Riot: mostra o que o Entry neste PC mostra, somente leitura. Não pode dar dodge nem mudar configurações, não recebe senhas nem IDs de conta, e nomes ocultos continuam ocultos.', 'Désactivé par défaut. Entry n’écoute que sur l’adresse du réseau domestique de ce PC et ne répond qu’aux appareils de votre réseau. Votre téléphone ne se connecte jamais à Riot : il montre ce que montre Entry sur ce PC, en lecture seule. Il ne peut ni esquiver ni changer les paramètres, ne reçoit ni mots de passe ni identifiants de compte, et les noms masqués restent masqués.', 'Standardmäßig aus. Entry lauscht nur auf der Heimnetz-Adresse dieses PCs und antwortet nur Geräten in deinem Heimnetz. Dein Handy meldet sich nie bei Riot an: Es zeigt, was Entry auf diesem PC zeigt, nur lesend. Es kann nicht dodgen oder Einstellungen ändern, bekommt keine Passwörter oder Konto-IDs, und verborgene Namen bleiben verborgen.', '初期設定はオフです。EntryはこのPCのホームネットワークのアドレスでのみ待ち受け、ホームネットワーク内の端末にだけ応答します。スマホはRiotにサインインしません。このPCのEntryの表示を閲覧のみで表示します。ドッジや設定変更はできず、パスワードやアカウントIDは送られず、非表示の名前は非表示のままです。', '기본값은 꺼짐입니다. Entry는 이 PC의 홈 네트워크 주소에서만 수신하고 홈 네트워크의 기기에만 응답합니다. 휴대폰은 Riot에 로그인하지 않으며, 이 PC의 Entry가 보여주는 내용을 읽기 전용으로 보여줍니다. 닷지나 설정 변경은 할 수 없고, 비밀번호나 계정 ID는 받지 않으며, 숨긴 이름은 계속 숨겨집니다.', 'Varsayılan olarak kapalı. Entry yalnızca bu bilgisayarın ev ağı adresinde dinler ve yalnızca ev ağındaki cihazlara yanıt verir. Telefonun asla Riot’a giriş yapmaz: bu bilgisayardaki Entry’nin gösterdiğini salt okunur gösterir. Dodge atamaz, ayar değiştiremez, şifre veya hesap kimliği almaz ve gizli isimler gizli kalır.'],
    'set.phoneNA': ['Phone companion is not available in this version.', 'El acompañante móvil no está disponible en esta versión.', 'O companheiro no celular não está disponível nesta versão.', 'Le compagnon mobile n’est pas disponible dans cette version.', 'Der Handy-Begleiter ist in dieser Version nicht verfügbar.', 'このバージョンではスマホ連携は使えません。', '이 버전에서는 휴대폰 연동을 사용할 수 없습니다.', 'Telefon eşlikçisi bu sürümde yok.'],
    'set.phoneLan': ['The connection isn’t encrypted (a home network has no HTTPS certificate), so use it only on a Wi-Fi you trust. The first time, Windows may ask whether Entry can use the network: allow Private networks only.', 'La conexión no está cifrada (una red doméstica no tiene certificado HTTPS), así que úsalo solo en un Wi-Fi de confianza. La primera vez, Windows puede preguntar si Entry puede usar la red: permite solo redes privadas.', 'A conexão não é criptografada (uma rede doméstica não tem certificado HTTPS), então use só em um Wi-Fi de confiança. Na primeira vez, o Windows pode perguntar se o Entry pode usar a rede: permita só redes privadas.', 'La connexion n’est pas chiffrée (un réseau domestique n’a pas de certificat HTTPS) : utilisez-la uniquement sur un Wi-Fi de confiance. La première fois, Windows peut demander si Entry peut utiliser le réseau : autorisez uniquement les réseaux privés.', 'Die Verbindung ist nicht verschlüsselt (ein Heimnetz hat kein HTTPS-Zertifikat), nutze sie also nur in einem WLAN, dem du vertraust. Beim ersten Mal fragt Windows evtl., ob Entry das Netzwerk nutzen darf: erlaube nur private Netzwerke.', '通信は暗号化されません（ホームネットワークにはHTTPS証明書がないため）。信頼できるWi-Fiでのみ使ってください。初回はWindowsがEntryのネットワーク利用を確認する場合があります。プライベートネットワークのみ許可してください。', '연결은 암호화되지 않으므로(홈 네트워크에는 HTTPS 인증서가 없음) 신뢰하는 Wi-Fi에서만 사용하세요. 처음에는 Windows가 Entry의 네트워크 사용을 물을 수 있습니다: 개인 네트워크만 허용하세요.', 'Bağlantı şifreli değildir (ev ağında HTTPS sertifikası yoktur), bu yüzden yalnızca güvendiğin bir Wi-Fi’da kullan. İlk seferde Windows, Entry’nin ağı kullanıp kullanamayacağını sorabilir: yalnızca özel ağlara izin ver.'],
    'ph.back': ['Back', 'Atrás', 'Voltar', 'Retour', 'Zurück', '戻る', '뒤로', 'Geri'],
    'ph.pages': ['Pages', 'Páginas', 'Páginas', 'Pages', 'Seiten', 'ページ', '페이지', 'Sayfalar'],
    'ph.tabLive': ['Live', 'Directo', 'Ao vivo', 'Direct', 'Live', 'ライブ', '실시간', 'Canlı'],
    'ph.tabRank': ['Rank', 'Rango', 'Ranque', 'Rang', 'Rang', 'ランク', '랭크', 'Rütbe'],
    'ph.tabMatches': ['Matches', 'Partidas', 'Partidas', 'Matchs', 'Matches', 'マッチ', '매치', 'Maçlar'],
    'ph.tabStore': ['Store', 'Tienda', 'Loja', 'Boutique', 'Shop', 'ストア', '상점', 'Mağaza'],
    'ph.tabDodges': ['Dodges', 'Abandonos', 'Dodges', 'Esquives', 'Dodges', 'ドッジ', '닷지', 'Dodge'],
    'ph.tabFriends': ['Friends', 'Amigos', 'Amigos', 'Amis', 'Freunde', 'フレンド', '친구', 'Arkadaşlar'],
    'ph.unranked': ['Unranked', 'Sin rango', 'Sem ranque', 'Non classé', 'Unranked', 'ランクなし', '언랭크', 'Derecesiz'],
    'ph.justNow': ['just now', 'ahora mismo', 'agora', 'à l’instant', 'gerade eben', 'たった今', '방금', 'az önce'],
    'ph.minAgo': ['{n} min ago', 'hace {n} min', 'há {n} min', 'il y a {n} min', 'vor {n} Min.', '{n}分前', '{n}분 전', '{n} dk önce'],
    'ph.hAgo': ['{n} h ago', 'hace {n} h', 'há {n} h', 'il y a {n} h', 'vor {n} Std.', '{n}時間前', '{n}시간 전', '{n} sa önce'],
    'ph.dAgo': ['{n} d ago', 'hace {n} d', 'há {n} d', 'il y a {n} j', 'vor {n} T.', '{n}日前', '{n}일 전', '{n} gün önce'],
    'ph.hiddenWhy': ['This player hides their name, so it stays hidden here too', 'Este jugador oculta su nombre, así que aquí también sigue oculto', 'Este jogador oculta o nome, então ele continua oculto aqui também', 'Ce joueur masque son nom, il reste donc masqué ici aussi', 'Dieser Spieler verbirgt seinen Namen, daher bleibt er auch hier verborgen', 'このプレイヤーは名前を非表示にしているため、ここでも非表示です', '이 플레이어는 이름을 숨겼으므로 여기서도 숨겨집니다', 'Bu oyuncu adını gizliyor, bu yüzden burada da gizli kalır'],
    'ph.hidden': ['Hidden player', 'Jugador oculto', 'Jogador oculto', 'Joueur masqué', 'Verborgener Spieler', '非表示のプレイヤー', '숨겨진 플레이어', 'Gizli oyuncu'],
    'ph.pausedTitle': ['Paused while you play', 'En pausa mientras juegas', 'Pausado enquanto você joga', 'En pause pendant que vous jouez', 'Pausiert, während du spielst', 'プレイ中は一時停止', '플레이 중 일시정지', 'Oynarken duraklatıldı'],
    'ph.paused': ['Entry on your PC is in Game mode. This loads after the match.', 'Entry en tu PC está en modo juego. Esto se carga tras la partida.', 'O Entry no seu PC está no modo jogo. Isto carrega depois da partida.', 'Entry sur votre PC est en mode jeu. Ceci se charge après le match.', 'Entry auf deinem PC ist im Spielmodus. Das lädt nach dem Match.', 'PCのEntryはゲームモード中です。マッチ後に読み込みます。', 'PC의 Entry가 게임 모드입니다. 매치가 끝나면 불러옵니다.', 'Bilgisayarındaki Entry oyun modunda. Bu, maçtan sonra yüklenir.'],
    'ph.tabOffTitle': ['Turned off', 'Desactivado', 'Desligado', 'Désactivé', 'Ausgeschaltet', 'オフ', '꺼짐', 'Kapalı'],
    'ph.tabOff': ['This tab is turned off in Entry on your PC.', 'Esta pestaña está desactivada en Entry en tu PC.', 'Esta aba está desligada no Entry do seu PC.', 'Cet onglet est désactivé dans Entry sur votre PC.', 'Dieser Tab ist in Entry auf deinem PC ausgeschaltet.', 'このタブはPCのEntryでオフになっています。', '이 탭은 PC의 Entry에서 꺼져 있습니다.', 'Bu sekme bilgisayarındaki Entry’de kapalı.'],
    'ph.offlineTitle': ['Can’t reach your PC', 'No se puede conectar con tu PC', 'Não foi possível alcançar seu PC', 'Impossible de joindre votre PC', 'PC nicht erreichbar', 'PCに接続できません', 'PC에 연결할 수 없습니다', 'Bilgisayarına ulaşılamıyor'],
    'ph.offline': ['Check that your phone is on the same Wi-Fi and Entry is open on your PC.', 'Comprueba que tu móvil está en el mismo Wi-Fi y que Entry está abierto en tu PC.', 'Verifique se o celular está no mesmo Wi-Fi e se o Entry está aberto no PC.', 'Vérifiez que votre téléphone est sur le même Wi-Fi et qu’Entry est ouvert sur votre PC.', 'Prüfe, ob dein Handy im selben WLAN ist und Entry auf deinem PC offen ist.', 'スマホが同じWi-Fiに接続され、PCでEntryが開いているか確認してください。', '휴대폰이 같은 Wi-Fi에 있고 PC에서 Entry가 열려 있는지 확인하세요.', 'Telefonunun aynı Wi-Fi’da olduğunu ve Entry’nin bilgisayarında açık olduğunu kontrol et.'],
    'ph.errorTitle': ['Couldn’t load this', 'No se pudo cargar', 'Não foi possível carregar', 'Impossible de charger', 'Konnte nicht laden', '読み込めませんでした', '불러오지 못했습니다', 'Yüklenemedi'],
    'ph.error': ['Entry on your PC didn’t answer. Try again in a moment.', 'Entry en tu PC no respondió. Inténtalo de nuevo en un momento.', 'O Entry no seu PC não respondeu. Tente de novo em instantes.', 'Entry sur votre PC n’a pas répondu. Réessayez dans un instant.', 'Entry auf deinem PC hat nicht geantwortet. Versuche es gleich noch einmal.', 'PCのEntryが応答しませんでした。少ししてからもう一度お試しください。', 'PC의 Entry가 응답하지 않았습니다. 잠시 후 다시 시도하세요.', 'Bilgisayarındaki Entry yanıt vermedi. Birazdan tekrar dene.'],
    'ph.pausedCopy': ['Game mode: showing the last copy from before the match.', 'Modo juego: se muestra la última copia de antes de la partida.', 'Modo jogo: mostrando a última cópia de antes da partida.', 'Mode jeu : affichage de la dernière copie d’avant le match.', 'Spielmodus: Zeigt den letzten Stand von vor dem Match.', 'ゲームモード：マッチ前の最後のデータを表示しています。', '게임 모드: 매치 전 마지막 데이터를 보여줍니다.', 'Oyun modu: maçtan önceki son kopya gösteriliyor.'],
    'ph.titleLive': ['Live match', 'Partida en directo', 'Partida ao vivo', 'Match en direct', 'Live-Match', 'ライブマッチ', '실시간 매치', 'Canlı maç'],
    'ph.titleRank': ['Rank', 'Rango', 'Ranque', 'Rang', 'Rang', 'ランク', '랭크', 'Rütbe'],
    'ph.titleMatches': ['Matches', 'Partidas', 'Partidas', 'Matchs', 'Matches', 'マッチ', '매치', 'Maçlar'],
    'ph.titleStore': ['Store', 'Tienda', 'Loja', 'Boutique', 'Shop', 'ストア', '상점', 'Mağaza'],
    'ph.titleDodges': ['Dodge log', 'Registro de abandonos', 'Registro de dodges', 'Journal des esquives', 'Dodge-Protokoll', 'ドッジ記録', '닷지 기록', 'Dodge kaydı'],
    'ph.titleFriends': ['Friends online', 'Amigos conectados', 'Amigos online', 'Amis en ligne', 'Freunde online', 'オンラインのフレンド', '온라인 친구', 'Çevrimiçi arkadaşlar'],
    'ph.connected': ['Connected', 'Conectado', 'Conectado', 'Connecté', 'Verbunden', '接続済み', '연결됨', 'Bağlandı'],
    'ph.clientOnly': ['Riot Client only', 'Solo Riot Client', 'Só o Riot Client', 'Riot Client seul', 'Nur Riot Client', 'Riotクライアントのみ', 'Riot 클라이언트만', 'Yalnızca Riot Client'],
    'ph.waiting': ['Waiting for VALORANT', 'Esperando a VALORANT', 'Aguardando o VALORANT', 'En attente de VALORANT', 'Warte auf VALORANT', 'VALORANTを待っています', 'VALORANT 대기 중', 'VALORANT bekleniyor'],
    'ph.gameOff': ['VALORANT not running', 'VALORANT no está abierto', 'VALORANT não está aberto', 'VALORANT n’est pas lancé', 'VALORANT läuft nicht', 'VALORANTは起動していません', 'VALORANT 실행 중 아님', 'VALORANT çalışmıyor'],
    'ph.agentSelect': ['Agent select', 'Selección de agentes', 'Seleção de agentes', 'Sélection des agents', 'Agentenauswahl', 'エージェント選択', '요원 선택', 'Ajan seçimi'],
    'ph.inMatch': ['In match', 'En partida', 'Em partida', 'En match', 'Im Match', 'マッチ中', '매치 중', 'Maçta'],
    'ph.inMenus': ['In menus', 'En menús', 'Nos menus', 'Dans les menus', 'In Menüs', 'メニュー', '메뉴', 'Menülerde'],
    'ph.peak': ['Peak {r}', 'Máximo {r}', 'Pico {r}', 'Pic {r}', 'Höchster {r}', '最高 {r}', '최고 {r}', 'Zirve {r}'],
    'ph.you': ['You', 'Tú', 'Você', 'Vous', 'Du', 'あなた', '나', 'Sen'],
    'ph.party': ['Party of {n}', 'Grupo de {n}', 'Grupo de {n}', 'Groupe de {n}', 'Gruppe ({n})', '{n}人パーティー', '{n}인 파티', '{n} kişilik grup'],
    'ph.nameHidden': ['Name hidden', 'Nombre oculto', 'Nome oculto', 'Nom masqué', 'Name verborgen', '名前非表示', '이름 숨김', 'Ad gizli'],
    'ph.noMatch': ['Not in a match', 'No estás en partida', 'Fora de partida', 'Pas en match', 'Nicht in einem Match', 'マッチ中ではありません', '매치 중이 아님', 'Maçta değil'],
    'ph.noMatchBody': ['When you queue up on your PC, both teams show here with ranks and recent stats.', 'Cuando entres en cola en tu PC, ambos equipos aparecerán aquí con rangos y estadísticas recientes.', 'Quando você entrar na fila no PC, os dois times aparecem aqui com ranques e estatísticas recentes.', 'Quand vous lancez une file sur votre PC, les deux équipes s’affichent ici avec rangs et stats récentes.', 'Wenn du am PC in die Warteschlange gehst, erscheinen hier beide Teams mit Rängen und aktuellen Stats.', 'PCでキューに入ると、両チームのランクと最近の成績がここに表示されます。', 'PC에서 대기열에 들어가면 양 팀의 랭크와 최근 기록이 여기에 표시됩니다.', 'Bilgisayarında sıraya girdiğinde iki takım rütbeleri ve son istatistikleriyle burada görünür.'],
    'ph.notRunning': ['Open VALORANT on your PC.', 'Abre VALORANT en tu PC.', 'Abra o VALORANT no PC.', 'Lancez VALORANT sur votre PC.', 'Starte VALORANT auf deinem PC.', 'PCでVALORANTを起動してください。', 'PC에서 VALORANT를 실행하세요.', 'Bilgisayarında VALORANT’ı aç.'],
    'ph.yourTeam': ['Your team', 'Tu equipo', 'Seu time', 'Votre équipe', 'Dein Team', '味方チーム', '우리 팀', 'Takımın'],
    'ph.enemyTeam': ['Enemy team', 'Equipo enemigo', 'Time inimigo', 'Équipe adverse', 'Gegnerteam', '敵チーム', '상대 팀', 'Rakip takım'],
    'ph.avg': ['Avg {r}', 'Media {r}', 'Média {r}', 'Moy. {r}', 'Ø {r}', '平均 {r}', '평균 {r}', 'Ort. {r}'],
    'ph.noAccount': ['No account yet', 'Aún no hay cuenta', 'Nenhuma conta ainda', 'Pas encore de compte', 'Noch kein Konto', 'アカウントはまだありません', '아직 계정이 없습니다', 'Henüz hesap yok'],
    'ph.session': ['This session', 'Esta sesión', 'Esta sessão', 'Cette session', 'Diese Session', 'このセッション', '이번 세션', 'Bu oturum'],
    'ph.last6h': ['last 6 hours', 'últimas 6 horas', 'últimas 6 horas', '6 dernières heures', 'letzte 6 Stunden', '過去6時間', '최근 6시간', 'son 6 saat'],
    'ph.wins': ['Wins', 'Victorias', 'Vitórias', 'Victoires', 'Siege', '勝利', '승리', 'Galibiyet'],
    'ph.losses': ['Losses', 'Derrotas', 'Derrotas', 'Défaites', 'Niederlagen', '敗北', '패배', 'Mağlubiyet'],
    'ph.actWin': ['Act win rate', '% victorias del acto', '% vitórias no ato', '% victoires de l’acte', 'Siegquote im Akt', 'アクト勝率', '액트 승률', 'Perde galibiyet oranı'],
    'ph.peakAct': ['Peak this act: {r}', 'Máximo del acto: {r}', 'Pico do ato: {r}', 'Pic de l’acte : {r}', 'Höchster Rang im Akt: {r}', '今アクトの最高：{r}', '이번 액트 최고: {r}', 'Bu perdedeki zirve: {r}'],
    'ph.rrHistory': ['RR history', 'Historial de RR', 'Histórico de RR', 'Historique des RR', 'RR-Verlauf', 'RR履歴', 'RR 기록', 'RR geçmişi'],
    'ph.noRanked': ['No ranked games yet this act.', 'Aún no hay partidas competitivas en este acto.', 'Nenhuma partida competitiva neste ato ainda.', 'Aucune partie classée dans cet acte pour l’instant.', 'Noch keine gewerteten Spiele in diesem Akt.', '今アクトのコンペティティブはまだありません。', '이번 액트에 경쟁전 기록이 아직 없습니다.', 'Bu perdede henüz rekabetçi maç yok.'],
    'ph.win': ['Win', 'Victoria', 'Vitória', 'Victoire', 'Sieg', '勝利', '승리', 'Galibiyet'],
    'ph.loss': ['Loss', 'Derrota', 'Derrota', 'Défaite', 'Niederlage', '敗北', '패배', 'Mağlubiyet'],
    'ph.draw': ['Draw', 'Empate', 'Empate', 'Égalité', 'Unentschieden', '引き分け', '무승부', 'Berabere'],
    'ph.noMatches': ['No matches yet', 'Aún no hay partidas', 'Nenhuma partida ainda', 'Pas encore de matchs', 'Noch keine Matches', 'マッチはまだありません', '아직 매치가 없습니다', 'Henüz maç yok'],
    'ph.more': ['Show more', 'Ver más', 'Mostrar mais', 'Afficher plus', 'Mehr anzeigen', 'さらに表示', '더 보기', 'Daha fazla'],
    'ph.mins': ['{n} min', '{n} min', '{n} min', '{n} min', '{n} Min.', '{n}分', '{n}분', '{n} dk'],
    'ph.rounds': ['{n} rounds', '{n} rondas', '{n} rodadas', '{n} manches', '{n} Runden', '{n}ラウンド', '{n}라운드', '{n} raunt'],
    'ph.player': ['Player', 'Jugador', 'Jogador', 'Joueur', 'Spieler', 'プレイヤー', '플레이어', 'Oyuncu'],
    'ph.noStore': ['Store not loaded yet', 'La tienda aún no se ha cargado', 'A loja ainda não carregou', 'Boutique pas encore chargée', 'Shop noch nicht geladen', 'ストアはまだ読み込まれていません', '상점을 아직 불러오지 않았습니다', 'Mağaza henüz yüklenmedi'],
    'ph.noStoreBody': ['It loads when VALORANT is open on your PC.', 'Se carga cuando VALORANT está abierto en tu PC.', 'Carrega quando o VALORANT está aberto no PC.', 'Elle se charge quand VALORANT est ouvert sur votre PC.', 'Er lädt, wenn VALORANT auf deinem PC offen ist.', 'PCでVALORANTが開いていると読み込まれます。', 'PC에서 VALORANT가 열려 있으면 불러옵니다.', 'Bilgisayarında VALORANT açıkken yüklenir.'],
    'ph.daily': ['Daily offers', 'Ofertas diarias', 'Ofertas diárias', 'Offres du jour', 'Tagesangebote', 'デイリーオファー', '일일 상품', 'Günlük teklifler'],
    'ph.resetsIn': ['Resets in {t}', 'Se renueva en {t}', 'Renova em {t}', 'Renouvelée dans {t}', 'Neu in {t}', '{t}後に更新', '{t} 후 갱신', '{t} sonra yenilenir'],
    'ph.endsIn': ['Ends in {t}', 'Termina en {t}', 'Termina em {t}', 'Fin dans {t}', 'Endet in {t}', '残り{t}', '{t} 후 종료', '{t} sonra biter'],
    'ph.accessories': ['Accessories', 'Accesorios', 'Acessórios', 'Accessoires', 'Accessoires', 'アクセサリー', '액세서리', 'Aksesuarlar'],
    'ph.penalty': ['Penalty', 'Penalización', 'Penalidade', 'Pénalité', 'Strafe', 'ペナルティ', '페널티', 'Ceza'],
    'ph.gamesLeft': ['{n} games left', 'Quedan {n} partidas', 'Faltam {n} partidas', 'Encore {n} parties', 'Noch {n} Spiele', '残り{n}試合', '{n}게임 남음', '{n} maç kaldı'],
    'ph.lastN': ['Your last {n} games', 'Tus últimas {n} partidas', 'Suas últimas {n} partidas', 'Vos {n} dernières parties', 'Deine letzten {n} Spiele', '直近{n}試合', '최근 {n}게임', 'Son {n} maçın'],
    'ph.dodges': ['Dodges', 'Abandonos', 'Dodges', 'Esquives', 'Dodges', 'ドッジ', '닷지', 'Dodge'],
    'ph.remakes': ['Remakes', 'Remakes', 'Remakes', 'Remakes', 'Remakes', 'リメイク', '리메이크', 'Remake'],
    'ph.lastDodgeRR': ['Last dodge RR', 'RR del último abandono', 'RR do último dodge', 'RR dernière esquive', 'RR letzter Dodge', '直近ドッジのRR', '최근 닷지 RR', 'Son dodge RR'],
    'ph.howRemake': ['Remake vote', 'Votación de remake', 'Votação de remake', 'Vote de remake', 'Remake-Abstimmung', 'リメイク投票', '리메이크 투표', 'Remake oylaması'],
    'ph.howButton': ['Dodged in Entry', 'Abandonado en Entry', 'Dodge pelo Entry', 'Esquivé dans Entry', 'In Entry gedodged', 'Entryでドッジ', 'Entry에서 닷지', 'Entry’den dodge'],
    'ph.howYou': ['Likely you', 'Probablemente tú', 'Provavelmente você', 'Probablement vous', 'Wahrscheinlich du', 'おそらくあなた', '아마도 나', 'Muhtemelen sen'],
    'ph.howOther': ['Someone else', 'Otra persona', 'Outra pessoa', 'Quelqu’un d’autre', 'Jemand anderes', '他の誰か', '다른 사람', 'Başka biri'],
    'ph.howEnded': ['Agent select ended', 'La selección de agentes terminó', 'A seleção de agentes terminou', 'Sélection des agents terminée', 'Agentenauswahl beendet', 'エージェント選択が終了', '요원 선택 종료', 'Ajan seçimi bitti'],
    'ph.noDodges': ['No dodges logged.', 'No hay abandonos registrados.', 'Nenhum dodge registrado.', 'Aucune esquive enregistrée.', 'Keine Dodges protokolliert.', 'ドッジの記録はありません。', '기록된 닷지가 없습니다.', 'Kayıtlı dodge yok.'],
    'ph.fMatch': ['In a match', 'En partida', 'Em partida', 'En match', 'Im Match', 'マッチ中', '매치 중', 'Maçta'],
    'ph.fQueue': ['In queue', 'En cola', 'Na fila', 'En file', 'In der Warteschlange', 'キュー中', '대기열', 'Sırada'],
    'ph.fOther': ['Playing another game', 'Jugando a otro juego', 'Jogando outro jogo', 'Joue à un autre jeu', 'Spielt ein anderes Spiel', '他のゲームをプレイ中', '다른 게임 중', 'Başka bir oyun oynuyor'],
    'ph.fOnline': ['Online', 'Conectado', 'Online', 'En ligne', 'Online', 'オンライン', '온라인', 'Çevrimiçi'],
    'ph.fAway': ['Away', 'Ausente', 'Ausente', 'Absent', 'Abwesend', '退席中', '자리 비움', 'Uzakta'],
    'ph.noFriends': ['No friends online', 'No hay amigos conectados', 'Nenhum amigo online', 'Aucun ami en ligne', 'Keine Freunde online', 'オンラインのフレンドはいません', '온라인 친구 없음', 'Çevrimiçi arkadaş yok'],
    'ph.onlineN': ['{n} online', '{n} conectados', '{n} online', '{n} en ligne', '{n} online', '{n}人オンライン', '{n}명 온라인', '{n} çevrimiçi'],
    'ph.readOnly': ['Read-only view of Entry on your PC', 'Vista de solo lectura de Entry en tu PC', 'Visualização somente leitura do Entry no seu PC', 'Vue en lecture seule d’Entry sur votre PC', 'Nur-Lese-Ansicht von Entry auf deinem PC', 'PCのEntryの閲覧専用ビュー', 'PC Entry의 읽기 전용 보기', 'Bilgisayarındaki Entry’nin salt okunur görünümü'],
    'ph.codeLabel': ['6-digit code', 'Código de 6 dígitos', 'Código de 6 dígitos', 'Code à 6 chiffres', '6-stelliger Code', '6桁のコード', '6자리 코드', '6 haneli kod'],
    'ph.pairBtn': ['Pair this phone', 'Vincular este móvil', 'Parear este celular', 'Associer ce téléphone', 'Dieses Handy koppeln', 'このスマホをペアリング', '이 휴대폰 페어링', 'Bu telefonu eşle'],
    'ph.pairTitle': ['Pair this phone', 'Vincula este móvil', 'Pareie este celular', 'Associez ce téléphone', 'Dieses Handy koppeln', 'このスマホをペアリング', '이 휴대폰 페어링', 'Bu telefonu eşle'],
    'ph.pairBody': ['See your live match, rank, matches, store, dodge log and friends from Entry on your PC.', 'Consulta tu partida en directo, rango, partidas, tienda, registro de abandonos y amigos desde Entry en tu PC.', 'Veja sua partida ao vivo, ranque, partidas, loja, registro de dodges e amigos do Entry no seu PC.', 'Consultez votre match en direct, rang, matchs, boutique, journal des esquives et amis depuis Entry sur votre PC.', 'Sieh dein Live-Match, Rang, Matches, Shop, Dodge-Protokoll und Freunde aus Entry auf deinem PC.', 'PCのEntryからライブマッチ、ランク、マッチ、ストア、ドッジ記録、フレンドを確認できます。', 'PC의 Entry에서 실시간 매치, 랭크, 매치, 상점, 닷지 기록, 친구를 확인하세요.', 'Bilgisayarındaki Entry’den canlı maçını, rütbeni, maçlarını, mağazanı, dodge kaydını ve arkadaşlarını gör.'],
    'ph.pairStep1': ['On your PC, open Entry → Settings → Phone companion.', 'En tu PC, abre Entry → Ajustes → Acompañante móvil.', 'No PC, abra Entry → Configurações → Companheiro no celular.', 'Sur votre PC, ouvrez Entry → Paramètres → Compagnon mobile.', 'Öffne am PC Entry → Einstellungen → Handy-Begleiter.', 'PCでEntry → 設定 → スマホ連携 を開きます。', 'PC에서 Entry → 설정 → 휴대폰 연동을 엽니다.', 'Bilgisayarında Entry → Ayarlar → Telefon eşlikçisi’ni aç.'],
    'ph.pairStep2': ['Press Pair a phone, then scan the QR code, or type the 6-digit code here.', 'Pulsa Vincular un móvil y escanea el código QR, o escribe aquí el código de 6 dígitos.', 'Toque em Parear um celular e escaneie o QR code, ou digite aqui o código de 6 dígitos.', 'Appuyez sur Associer un téléphone, puis scannez le QR code ou saisissez ici le code à 6 chiffres.', 'Drücke Handy koppeln und scanne den QR-Code oder gib hier den 6-stelligen Code ein.', '「スマホをペアリング」を押してQRコードをスキャンするか、ここに6桁のコードを入力します。', '휴대폰 페어링을 누른 뒤 QR 코드를 스캔하거나 여기에 6자리 코드를 입력하세요.', 'Telefon eşle’ye bas, ardından QR kodu tara ya da 6 haneli kodu buraya yaz.'],
    'ph.lanNote': ['Works on your home Wi-Fi only. The connection isn’t encrypted, so this view is read-only.', 'Solo funciona en el Wi-Fi de casa. La conexión no está cifrada, así que esta vista es de solo lectura.', 'Funciona só no Wi-Fi de casa. A conexão não é criptografada, então esta visualização é somente leitura.', 'Fonctionne uniquement sur le Wi-Fi de la maison. La connexion n’est pas chiffrée, cette vue est donc en lecture seule.', 'Funktioniert nur im WLAN zu Hause. Die Verbindung ist nicht verschlüsselt, daher ist diese Ansicht nur lesend.', '自宅のWi-Fiでのみ使えます。通信は暗号化されないため、閲覧専用です。', '집 Wi-Fi에서만 작동합니다. 연결이 암호화되지 않으므로 읽기 전용입니다.', 'Yalnızca ev Wi-Fi’ında çalışır. Bağlantı şifreli olmadığından bu görünüm salt okunurdur.'],
    'ph.pairWrong': ['That code didn’t match. Check the code in Entry on your PC.', 'Ese código no coincide. Revisa el código en Entry en tu PC.', 'Esse código não confere. Verifique o código no Entry do PC.', 'Ce code ne correspond pas. Vérifiez le code dans Entry sur votre PC.', 'Der Code stimmt nicht. Prüfe den Code in Entry auf deinem PC.', 'コードが一致しません。PCのEntryでコードを確認してください。', '코드가 일치하지 않습니다. PC의 Entry에서 코드를 확인하세요.', 'Kod eşleşmedi. Bilgisayarındaki Entry’de kodu kontrol et.'],
    'ph.pairNone': ['Press Pair a phone in Entry on your PC first.', 'Primero pulsa Vincular un móvil en Entry en tu PC.', 'Primeiro toque em Parear um celular no Entry do PC.', 'Appuyez d’abord sur Associer un téléphone dans Entry sur votre PC.', 'Drücke zuerst Handy koppeln in Entry auf deinem PC.', 'まずPCのEntryで「スマホをペアリング」を押してください。', '먼저 PC의 Entry에서 휴대폰 페어링을 누르세요.', 'Önce bilgisayarındaki Entry’de Telefon eşle’ye bas.'],
    'ph.pairTooMany': ['Too many tries. Wait a few minutes, then press Pair a phone again.', 'Demasiados intentos. Espera unos minutos y vuelve a pulsar Vincular un móvil.', 'Tentativas demais. Aguarde alguns minutos e toque em Parear um celular de novo.', 'Trop d’essais. Attendez quelques minutes, puis appuyez de nouveau sur Associer un téléphone.', 'Zu viele Versuche. Warte ein paar Minuten und drücke dann erneut Handy koppeln.', '試行回数が多すぎます。数分待ってから再度「スマホをペアリング」を押してください。', '시도 횟수가 너무 많습니다. 몇 분 후 휴대폰 페어링을 다시 누르세요.', 'Çok fazla deneme. Birkaç dakika bekle, sonra Telefon eşle’ye yeniden bas.'],
    'ph.pairFull': ['Remove a phone in Entry on your PC first.', 'Primero quita un móvil en Entry en tu PC.', 'Primeiro remova um celular no Entry do PC.', 'Retirez d’abord un téléphone dans Entry sur votre PC.', 'Entferne zuerst ein Handy in Entry auf deinem PC.', 'まずPCのEntryでスマホを削除してください。', '먼저 PC의 Entry에서 휴대폰을 삭제하세요.', 'Önce bilgisayarındaki Entry’den bir telefon kaldır.'],
    'ph.last10': ['Last 10 ranked games', 'Últimas 10 competitivas', 'Últimas 10 competitivas', '10 dernières parties classées', 'Letzte 10 gewertete Spiele', '直近10試合（コンペ）', '최근 경쟁전 10게임', 'Son 10 rekabetçi maç'],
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
