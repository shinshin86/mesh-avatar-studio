import type { LiveExpression } from 'mesh-avatar';
import type { Language } from './i18n';

export const mediaExportText = {
  en: {
    title: 'Export images and video', resolution: 'Height', background: 'Background', transparent: 'Transparent',
    green: 'Green screen', white: 'White', custom: 'Custom color', color: 'Background color', expression: 'Expression',
    settings: 'Uses the preview’s pose, overlays, lighting, and lip sync settings.',
    images: 'Images', png: 'Export PNG', zip: 'Export all 8 expressions (ZIP)',
    video: 'Video', mode: 'Source', idle: 'Idle animation', motion: 'Built-in motion', kana: 'Kana lip sync', audio: 'Local audio',
    duration: 'Duration (seconds)', motionName: 'Motion', text: 'Japanese kana', speed: 'Speed (morae per second)',
    file: 'Audio file', audioLimit: 'Up to 60 seconds. The audio stays in this browser and is included in the WebM.',
    fps: 'Frame rate', webm: 'Export WebM',
    compatibility: 'Chrome and Edge can record transparent WebM. Use a player or editor that supports WebM alpha to keep the background transparent. Solid backgrounds work in more players.',
    unsupported: 'This browser cannot record WebM with these settings. You can still export PNG and ZIP.',
    exporting: 'Exporting…', progress: 'Export progress', cancel: 'Cancel', canceling: 'Canceling…',
    canceled: 'Export canceled.', done: 'Download started.', failed: 'Could not export the file. Check the settings and try again.',
    audioTooLong: 'Choose an audio file that is 60 seconds or shorter.',
    expressions: { neutral: 'Neutral', smile: 'Smile', shy: 'Shy', surprise: 'Surprise', halfLidded: 'Half-lidded', angry: 'Angry', sad: 'Sad', wink: 'Wink' },
  },
  ja: {
    title: '画像と動画を書き出す', resolution: '高さ', background: '背景', transparent: '透明',
    green: 'グリーンバック', white: '白', custom: '色を指定', color: '背景色', expression: '表情',
    settings: 'プレビューで設定したポーズ、追加レイヤー、照明、口の動きを反映します。',
    images: '画像', png: 'PNGを書き出す', zip: '8つの表情をまとめて保存（ZIP）',
    video: '動画', mode: '動きの種類', idle: '待機モーション', motion: '内蔵モーション', kana: 'かなで口を動かす', audio: '音声ファイル',
    duration: '長さ（秒）', motionName: 'モーション', text: 'ひらがな・カタカナ', speed: '速さ（拍／秒）',
    file: '音声ファイルを選ぶ', audioLimit: '60秒まで。音声はブラウザー内で処理し、動画に含めます。',
    fps: 'フレームレート', webm: 'WebMを書き出す',
    compatibility: 'Chrome・Edgeで背景が透明なWebMを書き出せます。透明のまま使うには、WebMの透過に対応した再生・編集ソフトが必要です。単色の背景は、より多くの環境で再生できます。',
    unsupported: 'このブラウザーでは選択した設定でWebMを書き出せません。PNGとZIPは利用できます。',
    exporting: '書き出し中…', progress: '書き出しの進み具合', cancel: 'キャンセル', canceling: 'キャンセル中…',
    canceled: '書き出しをキャンセルしました。', done: 'ダウンロードを開始しました。', failed: '書き出せませんでした。設定を確認してもう一度お試しください。',
    audioTooLong: '60秒以内の音声ファイルを選んでください。',
    expressions: { neutral: 'ふつう', smile: '笑顔', shy: '照れ', surprise: '驚き', halfLidded: '半目', angry: '怒り', sad: '悲しみ', wink: 'ウインク' },
  },
  zh: {
    title: '导出图像和视频', resolution: '高度', background: '背景', transparent: '透明',
    green: '绿幕', white: '白色', custom: '自定义颜色', color: '背景颜色', expression: '表情',
    settings: '沿用预览中的姿势、叠加图层、光照和口型设置。',
    images: '图像', png: '导出 PNG', zip: '打包全部 8 种表情（ZIP）',
    video: '视频', mode: '动作来源', idle: '待机动画', motion: '内置动作', kana: '日语假名口型', audio: '本地音频',
    duration: '时长（秒）', motionName: '动作', text: '日语假名', speed: '速度（拍／秒）',
    file: '选择音频文件', audioLimit: '最多 60 秒。音频在浏览器内处理，并包含在导出的视频中。',
    fps: '帧率', webm: '导出 WebM',
    compatibility: 'Chrome 和 Edge 可以录制透明背景的 WebM。请使用支持 WebM 透明通道的播放器或编辑器保留透明背景。纯色背景兼容更多播放器。',
    unsupported: '当前浏览器无法按这些设置录制 WebM。仍可导出 PNG 和 ZIP。',
    exporting: '正在导出…', progress: '导出进度', cancel: '取消', canceling: '正在取消…',
    canceled: '已取消导出。', done: '已开始下载。', failed: '无法导出文件。请检查设置后重试。',
    audioTooLong: '请选择不超过 60 秒的音频文件。',
    expressions: { neutral: '默认', smile: '微笑', shy: '害羞', surprise: '惊讶', halfLidded: '半睁眼', angry: '生气', sad: '悲伤', wink: '眨单眼' },
  },
} satisfies Record<Language, { expressions: Record<LiveExpression, string>; [key: string]: string | Record<LiveExpression, string> }>;

export const localizedMotion: Record<Language, Record<string, string>> = {
  en: {},
  ja: {
    nod: 'うなずく', tilt: '首をかしげる', think: '考え込む', giggle: 'くすっと笑う', surprise: '驚く', shy: '照れる',
    no: '首を振る', wink: 'ウインクする', greet: 'あいさつする', lookAround: '見回す', glance: '横を見る', sway: '体を揺らす',
    sigh: 'ため息をつく', doze: 'うとうとする', stretch: '伸びをする', lean: 'のぞき込む', hum: '耳を傾ける',
    tap: '指で軽くたたく', readNote: 'メモを読む', waiting: 'そわそわする', spaceOut: 'ぼんやりする',
  },
  zh: {
    nod: '点头', tilt: '歪头', think: '思考', giggle: '轻笑', surprise: '惊讶', shy: '害羞', no: '摇头', wink: '眨单眼',
    greet: '打招呼', lookAround: '环顾四周', glance: '侧目', sway: '摇摆', sigh: '叹气', doze: '打瞌睡', stretch: '伸懒腰',
    lean: '探头张望', hum: '侧耳倾听', tap: '轻敲', readNote: '读稿', waiting: '坐立不安', spaceOut: '发呆',
  },
};
