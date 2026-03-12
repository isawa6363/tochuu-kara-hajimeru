require('dotenv').config();
const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const crypto = require('crypto');
const path = require('path');

const app = express();
const anthropic = new Anthropic();

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// In-memory session store
const sessions = new Map();

// ─────────────────────────────────────────────
// WORLD GENERATION
// ─────────────────────────────────────────────

function worldGenPrompt() {
  return `あなたはテキストRPG「とちゅうからはじめる」の「壊れた世界」を生成しています。

舞台：ドラゴンクエストやファイナルファンタジーのような王道ファンタジー世界にある村「スキップ村」。
凶悪なドラゴンに3日間脅かされている。
別の勇者がすでに村を訪れ、その言動が村の人間関係やアイテム・状況を複雑に変えてしまった。
今の勇者（プレイヤー）はその事情を一切知らずに村へ降り立つ。

NPCの名前はドラクエ・FF風の和風ファンタジー名にすること。
「武器屋のじいさん」「宿屋のおかみ」「村長」「魔法使いの老婆」など、王道RPGのキャラクターで。

JSONオブジェクトのみを返してください。説明やmarkdownは一切不要。

{
  "blacksmith_name": "武器屋の店主の名前。田中・鈴木・佐藤・山田・伊藤・渡辺・小林などの日本人っぽい名前にすること",
  "blacksmith_status": "angry または neutral または friendly",
  "blacksmith_backstory": "前の勇者がなぜこの状態を引き起こしたか（一文、ファンタジー風）",
  "witch_name": "賢者の名前。日本人っぽい名前にすること",
  "witch_status": "cooperative または hostile または neutral",
  "witch_backstory": "魔法使いの現在の心境（一文）",
  "cave_shortcut_blocked": true または false,
  "cave_shortcut_reason": "塞がれている場合は一文（魔物が棲みついた、落石など）、そうでなければ null",
  "holy_sword_available": true または false,
  "holy_sword_reason": "使えない場合はどこへ行ったか（一文）、使えるなら null",
  "healing_potions_remaining": 1から4の数字,
  "dragon_egg_in_cave": true または false,
  "dragon_state": "enraged または sleeping または guarding_nest",
  "dragon_weakness": "聖なる光 または 氷 または 雷 または 炎",
  "guard_captain_alive": true または false,
  "guard_captain_name": "衛兵隊長の名前。日本人っぽい名前にすること",
  "guard_captain_reason": "死んでいる場合は一文、生きているなら null",
  "special_event": "前の勇者の行動による印象的な副作用（一文、王道RPGらしい内容）",
  "village_mood": "panicked または resigned または hopeful または angry",
  "innkeeper_name": "宿屋の主人の名前。日本人っぽい名前にすること"
}

バリエーション豊かな組み合わせにしてください。`;
}

function introPrompt(ws) {
  return `あなたはドラゴンクエスト・ファイナルファンタジー風テキストRPG「とちゅうからはじめる」の冒頭を語るナレーターです。

プレイヤーはスキップ村に到着したばかりの勇者。ドラゴン退治の依頼を受けたが、過去3日間に何があったかは何も知らない。
文体はドラクエのような「〜した。〜である。」調の、温かみのある王道ファンタジー語り口で。

世界の状態（直接説明しないこと。風景・村人の様子・漂う空気だけで暗示すること）：
${JSON.stringify(ws, null, 2)}

到着シーンを4文で書いてください。なぜ村が荒れているかは説明しない。
王道RPGらしい情緒で、石畳の広場・村人の表情・燃えかけた何か・遠くから聞こえる音など、視覚と聴覚で緊張感を描く。

二人称（「あなたは〜」）。過去形。ドラクエ・FF風の語り口。村の広場で立ち止まるところで終わる。
余計な説明は一切なし。場面だけ。`;
}

// ─────────────────────────────────────────────
// ACTION RESOLUTION
// ─────────────────────────────────────────────

function actionPrompt(ws, history, action, wallHitHistory) {
  const recentHistory = history.slice(-8)
    .map(h => `勇者: ${h.action}\n結果: ${h.narrative}`)
    .join('\n\n');

  return `あなたはドラクエ・FF風テキストRPG「とちゅうからはじめる」のゲームマスターです。すべての応答は日本語・王道ファンタジー調で行ってください。

═══ 世界の状態 ═══
${JSON.stringify(ws, null, 2)}

═══ 壁ヒット履歴（勇者がここで既に詰まったことがある） ═══
${Object.keys(wallHitHistory).length > 0 ? JSON.stringify(wallHitHistory) : 'まだなし'}

═══ 直近の履歴 ═══
${recentHistory || 'ゲーム開始直後。'}

═══ 勇者の行動 ═══
「${action}」

═══ 既知の場所 ═══
村の広場、武器屋・防具屋（${ws.blacksmith_name || '武器屋'}の店）、賢者の家（${ws.witch_name || '魔法使い'}の住処）、
宿屋（${ws.innkeeper_name || '宿屋の主人'}の宿）、衛兵詰所、ドラゴンの洞窟、
裏山の近道、村の入口、村の井戸

═══ NPC ═══
- ${ws.blacksmith_name || 'ガルバ'}（武器屋・防具屋の店主）現在の状態: ${ws.blacksmith_status}
- ${ws.witch_name || 'メルキア'}（賢者・魔法使い）現在の状態: ${ws.witch_status}
- ${ws.innkeeper_name || 'マリナ'}（宿屋の主人）おしゃべりで村の事情をよく知っている
- ${ws.guard_captain_name || 'ガスト'}（衛兵隊長）生存: ${ws.guard_captain_alive}
- おびえた村人たち（断片的な情報を持っている）

═══ ゲームルール ═══
1. 壁: 世界の状態によって行動が阻まれる場合は、自然な失敗を見せる。理由の全貌は説明しない。
   NPCとの会話や探索で勇者が自力で気づくようにする。
   例：武器屋が怒っている → 「売れん！帰れ！」と追い払う。なぜかは言わない。

2. ヒント: NPCは関連する話題を直接聞かれた時だけ、過去をほのめかす。
   自分からは語らない。疲弊・悲嘆・怒りの中にいる。
   ドラクエ・FF風の短い台詞で応じる。

3. 理解: 勇者の行動が壁の文脈への理解を示している場合（例：事情を知った上での謝罪や適切な行動）、
   understood_context: true にする。

4. 勝利条件:
   - 戦闘勝利: ドラゴンの弱点（${ws.dragon_weakness}）に対応した武器・魔法を入手し、洞窟で戦う
   - 外交勝利: 洞窟の奥でドラゴンの卵を発見し、賢者や村長の協力を得て交渉する（スコアが高い）

5. ドラゴンの卵は洞窟の奥の部屋にある。最初の訪問では気づかない。注意深く探索すると発見できる。

6. 応答はドラクエ・FFらしい語り口で。「〜した。〜だった。」調。二人称・過去形・2〜3文。具体的に描写する。

JSONのみを返してください（markdownや説明は不要）:
{
  "narrative": "何が起きたか——2〜3文、二人称、過去形、ドラクエFF風日本語",
  "current_location": "勇者の現在地（日本語）",
  "wall_hit": false,
  "wall_type": null,
  "understood_context": false,
  "score_delta": -5,
  "game_over": false,
  "win": false,
  "win_type": null,
  "world_state_update": {},
  "items_visible": []
}

wall_type: 短い識別子（英語可）例: "weapon_shop_refused", "cave_shortcut", "no_weapon", "dragon_too_strong"
score_delta: 基本 -5/ターン。新規の壁ヒット -50。同じ壁の繰り返し -30。文脈理解後の行動 +80。戦闘勝利 +300。外交勝利 +500。
JSONオブジェクトのみを返すこと。`;
}

// ─────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────

function parseJSON(text) {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('No JSON found');
  return JSON.parse(match[0]);
}

const FALLBACK_WORLD = {
  blacksmith_name: '田中',
  blacksmith_status: 'angry',
  blacksmith_backstory: '前の勇者が酔っぱらい、ガルバの亡き息子の剣を「ガラクタ」と嘲った。',
  witch_name: '鈴木',
  witch_status: 'neutral',
  witch_backstory: '前の勇者が秘薬を無断で持ち去ったため、警戒している。',
  innkeeper_name: '佐藤',
  cave_shortcut_blocked: true,
  cave_shortcut_reason: '前の勇者が魔封じの札を破り、裏山に魔物が溢れてしまった。',
  holy_sword_available: false,
  holy_sword_reason: '前の勇者が持ち込んで洞窟に落としてきてしまった。',
  healing_potions_remaining: 2,
  dragon_egg_in_cave: true,
  dragon_state: 'enraged',
  dragon_weakness: '聖なる光',
  guard_captain_name: '山田',
  guard_captain_alive: true,
  guard_captain_reason: null,
  special_event: '前の勇者が「ドラゴンは賢者メルキアが呼んだ」という嘘の噂を村中に広めた。',
  village_mood: 'panicked'
};

// ─────────────────────────────────────────────
// ROUTES
// ─────────────────────────────────────────────

app.post('/api/new-game', async (req, res) => {
  try {
    // 1. Generate world state
    let worldState;
    try {
      const wsRes = await anthropic.messages.create({
        model: 'claude-sonnet-4-6',
        max_tokens: 800,
        messages: [{ role: 'user', content: worldGenPrompt() }]
      });
      worldState = parseJSON(wsRes.content[0].text);
    } catch (e) {
      console.warn('World gen failed, using fallback:', e.message);
      worldState = FALLBACK_WORLD;
    }

    // 2. Generate intro
    let intro;
    try {
      const introRes = await anthropic.messages.create({
        model: 'claude-sonnet-4-6',
        max_tokens: 350,
        messages: [{ role: 'user', content: introPrompt(worldState) }]
      });
      intro = introRes.content[0].text.trim();
    } catch (e) {
      intro = 'あなたはスキップ村の入口に降り立った。依頼状には「ドラゴンを倒してほしい」とだけ書かれていた。石畳の広場はひっそりと静まり返り、昼間だというのに人影がほとんどない。遠くで子供の泣き声が聞こえ、すぐに消えた。広場の中央に立つと、どこからか視線を感じた。';
    }

    const sessionId = crypto.randomBytes(8).toString('hex');
    sessions.set(sessionId, {
      worldState,
      score: 1000,
      turns: 0,
      maxTurns: 60,
      wallHits: 0,
      wallHitHistory: {},
      history: [],
      currentLocation: '村の広場',
      gameOver: false,
      createdAt: Date.now()
    });

    res.json({
      sessionId, intro, score: 1000, turns: 0, maxTurns: 60,
      npcNames: {
        blacksmith: worldState.blacksmith_name || 'ガルバ',
        sage:       worldState.witch_name || 'メルキア',
        innkeeper:  worldState.innkeeper_name || 'マリナ',
        guard:      worldState.guard_captain_alive ? (worldState.guard_captain_name || 'ガスト') : '衛兵',
      }
    });

  } catch (err) {
    console.error('new-game error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/action', async (req, res) => {
  const { sessionId, action } = req.body;
  const session = sessions.get(sessionId);

  if (!session) return res.status(404).json({ error: 'Session not found' });
  if (session.gameOver) {
    return res.json({
      narrative: 'The quest is already over.',
      gameOver: true,
      score: session.score,
      turns: session.turns
    });
  }

  session.turns++;

  // Turn limit
  if (session.turns > session.maxTurns) {
    session.gameOver = true;
    return res.json({
      narrative: 'ドラゴンが翼を広げ、スキップ村へと飛び立った。時は来てしまった。あなたは炎に包まれる村を、遠くから無力に見守るしかなかった。',
      gameOver: true,
      win: false,
      score: Math.max(0, session.score - 200),
      turns: session.turns,
      maxTurns: session.maxTurns,
      currentLocation: session.currentLocation
    });
  }

  try {
    const aiRes = await anthropic.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 700,
      messages: [{
        role: 'user',
        content: actionPrompt(session.worldState, session.history, action, session.wallHitHistory)
      }]
    });

    let result;
    try {
      result = parseJSON(aiRes.content[0].text);
    } catch (e) {
      result = {
        narrative: '不思議な力があなたを包んだ。気がつくと、元いた場所に戻っていた。',
        wall_hit: false,
        wall_type: null,
        understood_context: false,
        score_delta: -5,
        game_over: false,
        win: false,
        win_type: null,
        world_state_update: {},
        current_location: session.currentLocation,
        items_visible: []
      };
    }

    // Apply score
    const delta = typeof result.score_delta === 'number' ? result.score_delta : -5;
    session.score = Math.max(0, session.score + delta);

    // Track wall hits
    if (result.wall_hit && result.wall_type) {
      session.wallHits++;
      session.wallHitHistory[result.wall_type] = (session.wallHitHistory[result.wall_type] || 0) + 1;
    }

    // Update world state
    if (result.world_state_update && Object.keys(result.world_state_update).length > 0) {
      Object.assign(session.worldState, result.world_state_update);
    }

    if (result.current_location) {
      session.currentLocation = result.current_location;
    }

    session.history.push({ action, narrative: result.narrative });

    if (result.game_over || result.win) {
      session.gameOver = true;
    }

    res.json({
      narrative: result.narrative,
      currentLocation: session.currentLocation,
      score: session.score,
      turns: session.turns,
      maxTurns: session.maxTurns,
      wallHit: result.wall_hit || false,
      wallType: result.wall_type || null,
      understoodContext: result.understood_context || false,
      scoreDelta: delta,
      gameOver: result.game_over || false,
      win: result.win || false,
      winType: result.win_type || null,
      itemsVisible: result.items_visible || []
    });

  } catch (err) {
    console.error('action error:', err);
    session.turns--; // refund the turn
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/session/:id', (req, res) => {
  const s = sessions.get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Not found' });
  res.json({
    score: s.score,
    turns: s.turns,
    maxTurns: s.maxTurns,
    currentLocation: s.currentLocation,
    wallHits: s.wallHits,
    gameOver: s.gameOver
  });
});

// Clean up old sessions every 30 minutes
setInterval(() => {
  const now = Date.now();
  for (const [id, s] of sessions.entries()) {
    if (now - s.createdAt > 2 * 60 * 60 * 1000) sessions.delete(id);
  }
}, 30 * 60 * 1000);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n  ★ 壊れたクエスト ★`);
  console.log(`  起動中: http://localhost:${PORT}\n`);
});
