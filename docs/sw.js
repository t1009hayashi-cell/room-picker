/*
 * Service Worker。
 * アプリシェルはキャッシュ優先、data/*.json はネットワーク優先＋失敗時キャッシュとする。
 * 日次JSONは日付ごとに新規ファイルなので、一度取得したものは書き換わらない前提でよい。
 * ただし当日分は Actions の再実行で更新されうるため、常にネットワークを先に試す。
 */
// アプリシェルとデータで世代を分ける。
// コードを直したときは SHELL_VERSION だけ上げれば、
// オフライン用に貯めた日次JSONを捨てずに端末へ更新を届けられる。
// v2: 長押しメニュー抑止とレイアウト修正（2026-08-02）
// v3: ジャンル名検索・絞り込み追加・並び順・URLコピー（2026-08-03）
// v4: 予約投稿・投稿文コピー・表示の絞り込み（2026-08-03）
// v5: 予約/投稿済みを日付ごとに記録・AI用プロンプト廃止（2026-08-03）
// v6: ジャンルの未反映を明示・反映手順の導線（2026-08-04）
// v7: ジャンル別表示・商品名コピー・投稿文をプロンプトの型に（2026-08-04）
// v8: ボタン配置の整列・警告のはみ出し修正・商品名を検索用に短縮（2026-08-04）
// v9: 追加要件v1.1（reviewAverage判定・クーポン抽出・dealScore・レビューURL）（2026-08-04）
// v10: 絞り込み欄のラベル位置を揃えた（2026-08-07）
// v11: 別の日に投稿済みの商品が分かるようにした（2026-08-07）
// v12: 投稿プロンプト最終版に対応・分析用の特徴記録・レビュー増加表示（2026-08-08）
// v13: 下書き生成を廃止・カレンダーの重なり修正・分類欄を縦積みに（2026-08-08）
// v14: カレンダーをGoogleカレンダー風に・CSVエクスポート追加（2026-08-18）
// v15: 追加要件v1.2（分類を4分類に固定・購入済み・いいね数・タグ候補）（2026-08-18）
// v16: いいね数をまとめて入れる一覧画面（2026-08-18）
// v17: 追加要件v1.3（価格下限1,000・価格帯プール・選定理由・手動追加・ROOM導線）（2026-08-19）
// v18: 手動追加した商品を投稿済みにできなかったのを修正（2026-08-25）
// v19: 楽天アプリの共有テキストをそのまま貼れるようにした（2026-08-25）
// v20: 投稿済みをその日基準に・選定基準の手動入力を廃止・作業の続きから開く（2026-09-06）
// v21: オリジナル写真の実績をタグ推測から本人の申告に変えた（2026-09-06）
// v22: 同じ日・同じ商品の投稿ログが2件できるのを止め、投稿一覧から消せるようにした（2026-09-10）
// v23: 投稿ログを待たずに保存・分類ダイアログが黙って閉じるのを止めた（2026-09-19）
// v24: 「続きから開く」で作業中の商品まで飛べるようにした（2026-09-22）
// v25: 下書き・予約の一覧を追加（2026-09-24）
// v26: 未記入のみの絞り込みと、投稿予定日モードでの除外品表示（2026-10-22）
// v27: 「さらに表示」で増えたぶんの先頭に送る（2026-10-26）
// v28: 投稿済みが候補を占めないようにした（2026-12-01）
const SHELL_VERSION = 'v28';
const DATA_VERSION = 'v1';
const SHELL_CACHE = `room-shell-${SHELL_VERSION}`;
const DATA_CACHE = `room-data-${DATA_VERSION}`;

const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/style.css',
  './js/main.js',
  './js/lib/store.js',
  './js/lib/dataLoader.js',
  './js/lib/format.js',
  './js/lib/schedule.js',
  './js/lib/filters.js',
  './js/lib/genres.js',
  './js/lib/itemName.js',
  './js/lib/postFeatures.js',
  './js/lib/tagSuggest.js',
  './js/lib/manualItem.js',
  './js/lib/room.js',
  './js/lib/pools.js',
  './js/lib/modal.js',
  './js/lib/catalog.js',
  './js/lib/commentText.js',
  './js/lib/prompt.js',
  './js/lib/csv.js',
  './js/lib/csvExport.js',
  './js/lib/match.js',
  './js/lib/aggregate.js',
  './js/views/calendar.js',
  './js/views/dayList.js',
  './js/views/analytics.js',
  './js/views/likes.js',
  './js/views/drafts.js',
  './js/views/settings.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== SHELL_CACHE && k !== DATA_CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.includes('/data/')) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(DATA_CACHE).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached ?? Response.error())),
    );
    return;
  }

  // アプリシェルは stale-while-revalidate。
  // cache-first にすると、コードを直しても VERSION を上げるまで端末に更新が届かない。
  // キャッシュを即返しつつ裏で取り直すことで、オフライン起動と更新の両方を satisfy する。
  event.respondWith(
    caches.open(SHELL_CACHE).then(async (cache) => {
      const cached = await cache.match(request);
      const network = fetch(request)
        .then((response) => {
          if (response.ok) cache.put(request, response.clone());
          return response;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(network);
        return cached;
      }
      const response = await network;
      return response ?? Response.error();
    }),
  );
});
