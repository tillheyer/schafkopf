import { CardId, cardName, pointsOf, rankOf, sumPoints, SUIT_NAMES, suitOf } from './cards';
import { Contract, contractName, isSoloLike, isTrump, trickWinnerIndex, sameContract, trumpPower } from './rules';
import { Action, GameState, calledAcePlayed, canKontra, canRe, legalBids, legalCards } from './game';
import { knownEnemies, knownTeammates } from './ai';
import { redactFor } from './redact';
import { createRng } from './rng';
import { DEFAULT_TARIF } from './scoring';
import { chooseStrongBid, chooseStrongCard, strongDouble } from './strong';
import { MegaOptions, megaStrongOptions, netCardValues, MEGA_MIX } from './mega';
import { stakeOf } from './mega/features';

/**
 * Trainingsmodus: MEGA schaut dem Menschen über die Schulter.
 *
 * Vor dem eigenen Zug rechnet MEGA – genau wie als Gegner, also nur mit dem,
 * was der Mensch selbst sieht – für jede erlaubte Karte aus, wie viel Cent man
 * damit im Schnitt am Ende bekommt. Nach dem Zug wird verglichen: Wie viel
 * schlechter war die gespielte Karte als MEGAs Wahl? Dazu kommen kurze
 * Begründungen in einfachen Worten, damit auch Anfänger verstehen, warum.
 */

export type Grade = 'top' | 'gut' | 'ungenau' | 'fehler' | 'patzer' | 'info';

export const GRADE_LABEL: Record<Grade, string> = {
  top: 'Sehr gut',
  gut: 'Gut',
  ungenau: 'Ungenau',
  fehler: 'Fehler',
  patzer: 'Grober Fehler',
  info: 'Hinweis',
};

export interface CardAdvice {
  kind: 'card';
  /** Erlaubte Karten und MEGAs erwarteter Gewinn mit jeder davon (Cent, bis Spielende). */
  cards: CardId[];
  values: number[];
  /** Karte, die MEGA spielen würde. */
  best: CardId;
  /** Kontra/Re war möglich – und würde MEGA es geben? */
  canDouble: 'kontra' | 're' | null;
  double: 'kontra' | 're' | null;
  /** Spielwert (Cent) – Maßstab dafür, wie schlimm ein Fehler ist. */
  stake: number;
  /** Warum MEGA diese Karte nimmt. */
  reason: string;
}

export interface BidAdvice {
  kind: 'bid';
  /** Durchgerechnete Ansagen und ihr erwarteter Gewinn (Weiter = 0). */
  bids: Contract[];
  evs: number[];
  best: Contract | null;
  reason: string;
}

export type Advice = CardAdvice | BidAdvice;

export interface Feedback {
  grade: Grade;
  /** Geschätzte Kosten des Zugs in Cent (null = nicht in Cent messbar). */
  cost: number | null;
  /** Eine Zeile für das Banner. */
  title: string;
  /** Ausführlichere Erklärung. */
  lines: string[];
  /** Für die Anzeige: was MEGA gespielt hätte und was gespielt wurde. */
  best?: CardId;
  played?: CardId;
  /** Werte aller Karten (für die Detailansicht). */
  cards?: CardId[];
  values?: number[];
}

/** Rechenzeit für die Einschätzung im Trainingsmodus (Handy!). */
const COACH_TIME_MS = 700;

const seedOf = (s: GameState, me: number): number => {
  let h = 2166136261;
  for (const x of s.initialHands[me] ?? []) for (let i = 0; i < x.length; i++) h = Math.imul(h ^ x.charCodeAt(i), 16777619);
  return (h ^ (s.tricks.length * 97 + (s.current?.cards.length ?? 0) * 7 + s.bids.length)) >>> 0;
};

// =============================================================== Karten

/** MEGAs Einschätzung aller erlaubten Karten (nur aus Sicht von `me`). */
export function adviseCard(full: GameState, me: number, opts: MegaOptions = {}): CardAdvice {
  const view = redactFor(full, me);
  const legal = legalCards(view, me);
  const rng = opts.rng ?? createRng(seedOf(full, me));
  const strong = megaStrongOptions(full, me, { timeMs: COACH_TIME_MS, ...opts, rng });
  const canDouble = canKontra(view, me) ? 'kontra' : canRe(view, me) ? 're' : null;
  const double = canDouble ? strongDouble(view, me, rng, strong) : null;
  let values = legal.map(() => 0);
  let best = legal[0];
  if (legal.length > 1) {
    let raw: number[] | null = null;
    best = chooseStrongCard(view, me, rng, { ...strong, onScores: (_c, v) => (raw = [...v]) });
    if (raw) {
      const mix = opts.mix ?? MEGA_MIX;
      const nn = netCardValues(full, me, legal, opts.net);
      values = (raw as number[]).map((v, i) => (1 - mix) * v + mix * nn[i]);
    }
  }
  return { kind: 'card', cards: legal, values, best, canDouble, double, stake: stakeOf(view), reason: cardReason(view, me, best) };
}

const round = (x: number) => Math.round(x);

/** Kartenname mit Artikel: König, Ober und Unter sind männlich, der Rest weiblich. */
export function withArticle(x: CardId, kasus: 'nom' | 'akk' | 'dat'): string {
  const male = ['K', 'O', 'U'].includes(rankOf(x));
  const art = male ? { nom: 'der', akk: 'den', dat: 'dem' }[kasus] : { nom: 'die', akk: 'die', dat: 'der' }[kasus];
  return `${art} ${cardName(x)}`;
}
const Cap = (t: string) => t[0].toUpperCase() + t.slice(1);

function gradeFor(cost: number, stake: number): Grade {
  if (round(cost) <= 0) return 'top';
  if (cost < 0.2 * stake) return 'gut';
  if (cost < 0.5 * stake) return 'ungenau';
  if (cost < 1.2 * stake) return 'fehler';
  return 'patzer';
}

export const centText = (c: number): string => `${round(c)} Cent`;
const signed = (c: number): string => `${c > 0.5 ? '+' : c < -0.5 ? '−' : '±'}${Math.abs(round(c))} Cent`;

/** Bewertung eines eigenen Zugs im Kartenspiel. */
export function judgeCardAction(advice: CardAdvice, full: GameState, me: number, action: Action): Feedback | null {
  const view = redactFor(full, me);
  const dbl = advice.canDouble ? (advice.canDouble === 'kontra' ? 'Kontra' : 'Re') : '';
  if (action.type !== 'play') return null;
  const notes: string[] = [];
  if (advice.double) notes.push(`MEGA hätte vorher noch ${dbl} gegeben. ${doubleReason(view, me, advice.double, true)}`);
  if (advice.cards.length === 1) {
    const forced = `${Cap(withArticle(action.card, 'nom'))} war die einzige erlaubte Karte`;
    if (!notes.length) return { grade: 'info', cost: null, title: `${forced} – hier gab es nichts zu entscheiden.`, lines: [`${forced}, darum gibt es hier keine Bewertung.`], played: action.card };
    return { grade: 'info', cost: null, title: `${forced} – aber MEGA hätte vorher ${dbl} gegeben.`, lines: notes, played: action.card };
  }
  const iBest = advice.cards.indexOf(advice.best);
  const iPlayed = advice.cards.indexOf(action.card);
  if (iPlayed < 0) return null;
  const cost = Math.max(0, advice.values[iBest] - advice.values[iPlayed]);
  const same = action.card === advice.best;
  const grade = same ? 'top' : gradeFor(cost, advice.stake);
  const base = { cards: advice.cards, values: advice.values, best: advice.best, played: action.card };
  if (same) {
    return { ...base, grade, cost: 0, title: `${cardName(action.card)} – genau MEGAs Wahl.`, lines: [advice.reason, ...notes] };
  }
  const lines: string[] = [];
  if (grade === 'top') {
    lines.push(`MEGA hätte ${withArticle(advice.best, 'akk')} gespielt, aber deine Karte ist praktisch genauso gut.`);
  } else {
    lines.push(`MEGA hätte ${withArticle(advice.best, 'akk')} gespielt. ${advice.reason}`);
    const why = whyWorse(view, me, action.card, advice.best);
    if (why) lines.push(why);
    lines.push(`Erwartet bis Spielende: mit deiner Karte ${signed(advice.values[iPlayed])}, mit MEGAs ${signed(advice.values[iBest])}.`);
  }
  lines.push(...notes);
  const title =
    grade === 'top'
      ? `${cardName(action.card)} – so gut wie MEGAs Wahl.`
      : `${GRADE_LABEL[grade]}: ${cardName(action.card)} kostet etwa ${centText(cost)}. MEGA: ${cardName(advice.best)}.`;
  return { ...base, grade, cost, title, lines };
}

/** Bewertung von Kontra/Re (geht auch, wenn man gerade nicht am Zug ist). */
export function judgeDouble(full: GameState, me: number, kind: 'kontra' | 're', opts: MegaOptions = {}): Feedback {
  const view = redactFor(full, me);
  const rng = opts.rng ?? createRng(seedOf(full, me));
  const mega = strongDouble(view, me, rng, megaStrongOptions(full, me, { timeMs: COACH_TIME_MS, ...opts, rng }));
  const word = kind === 'kontra' ? 'Kontra' : 'Re';
  if (mega === kind) return { grade: 'top', cost: null, title: `${word} – das hätte MEGA auch gegeben.`, lines: [doubleReason(view, me, kind, true)] };
  return { grade: 'info', cost: null, title: `MEGA hätte hier kein ${word} gegeben.`, lines: [doubleReason(view, me, kind, false)] };
}

/** Kurzer Tipp vor dem Zug. */
export function tipText(a: Advice): string {
  if (a.kind === 'bid') return a.best ? `MEGA würde ${contractName(a.best)} spielen. ${a.reason}` : `MEGA würde „weiter“ sagen. ${a.reason}`;
  const pre = a.double ? `MEGA würde zuerst ${a.double === 'kontra' ? 'Kontra' : 'Re'} geben, dann ` : 'MEGA würde ';
  return `${pre}${withArticle(a.best, 'akk')} spielen. ${a.reason}`;
}

/** Wer in der Lage sicher zu mir hält bzw. gegen mich spielt. */
function sides(v: GameState, me: number) {
  const mates = knownTeammates(v, me);
  const enemies = knownEnemies(v, me);
  const c = v.contract!;
  const onDeclarerSide = v.declarer === me || (v.partner === me && (c.kind === 'sauspiel' || c.kind === 'hochzeit'));
  return { mates, enemies, onDeclarerSide };
}

function cardReason(v: GameState, me: number, x: CardId): string {
  const c = v.contract!;
  const t = v.current!;
  const name = cardName(x);
  const { mates, enemies, onDeclarerSide } = sides(v, me);
  const trump = isTrump(x, c);
  if (c.kind === 'bettel') {
    if (v.declarer === me) return `Beim Bettel darfst du keinen Stich machen – mit ${withArticle(x, 'dat')} bleibst du am sichersten drunter.`;
    if (!t.cards.length) return `Als Gegner spielst du so an, dass der Spieler möglichst eine hohe Karte zugeben muss und sticht.`;
    return `Als Gegner lässt du den Spieler wenn möglich oben – ${withArticle(x, 'nom')} passt dafür am besten.`;
  }
  if (c.kind === 'ramsch') {
    return `Beim Ramsch zählt jedes Auge gegen dich: ${withArticle(x, 'nom')} hält deine Augen am niedrigsten.`;
  }
  if (!t.cards.length) {
    if (trump && onDeclarerSide) return `Trumpf ausspielen: so ziehst du den Gegnern die Trümpfe, und deine Farbkarten kommen später sicher durch.`;
    if (trump) return `Ausnahmsweise Trumpf anspielen: das nimmt dem Spieler Trümpfe weg, die ihm später fehlen.`;
    if (c.kind === 'sauspiel' && !onDeclarerSide && suitOf(x) === c.suit && !calledAcePlayed(v)) {
      return `Die Ruffarbe anspielen: dann muss die gerufene Sau fallen, und ihr seht, wer zum Spieler hält.`;
    }
    if (rankOf(x) === 'A') return `Eine Sau holt ihre Farbe meist sicher – solange noch keiner frei ist, gibt das 11 Augen und mehr.`;
    if (pointsOf(x) === 0) return `Eine kleine Farbkarte ausspielen: kostet kaum Augen, und vielleicht sticht dein Mitspieler.`;
    if (rankOf(x) === '10') {
      const ace = `${suitOf(x)}A` as CardId;
      const played = [...v.tricks.flatMap((tr) => tr.cards), ...t.cards];
      if (played.includes(ace)) return `Die ${SUIT_NAMES[suitOf(x)]}-Sau ist schon gefallen – jetzt ist deine Zehn die höchste Karte der Farbe.`;
    }
    if (pointsOf(x) < 10) return `Eine Farbe anspielen, ohne Sau oder Zehn zu riskieren.`;
    return `Mit ${withArticle(x, 'dat')} kommst du nach MEGAs Rechnung hier am besten weiter.`;
  }
  const cards = t.cards;
  const pts = sumPoints(cards);
  const wins = trickWinnerIndex([...cards, x], c) === cards.length;
  const winner = (t.leader + trickWinnerIndex(cards, c)) % 4;
  if (wins) {
    if (cards.length === 3) return `Du bist als Letzter dran und holst den Stich sicher (${pts + pointsOf(x)} Augen).`;
    if (trump && !isTrump(cards[0], c)) return `Du hast die Farbe nicht mehr – mit Trumpf stechen holst du die ${pts} Augen.`;
    if (pts >= 10) return `Im Stich liegen schon ${pts} Augen – die holst du dir.`;
    return `Mit ${withArticle(x, 'dat')} gehört der Stich dir – hoch genug, dass die anderen schwer drüberkommen.`;
  }
  if (mates.includes(winner)) {
    if (pointsOf(x) >= 10) return `Dein Mitspieler hat den Stich – da legst du viele Augen dazu („schmieren“).`;
    if (pointsOf(x) > 0) return `Dein Mitspieler hat den Stich – ein paar Augen dazu, ohne Wichtiges herzugeben.`;
    return `Dein Mitspieler hat den Stich, du musst nicht stechen.`;
  }
  if (pointsOf(x) === 0) return `Den Stich holst du nicht günstig – also eine Karte ohne Augen abwerfen.`;
  const losing = legalCards(v, me).filter((y) => trickWinnerIndex([...cards, y], c) !== cards.length);
  if (losing.every((y) => pointsOf(y) >= pointsOf(x))) return `${Cap(withArticle(x, 'nom'))} gibt hier am wenigsten her (${pointsOf(x)} Augen).`;
  if (!enemies.includes(winner)) return `Wer den Stich gerade hat, hält vielleicht zu dir – darum legt MEGA hier Augen dazu.`;
  return `${Cap(withArticle(x, 'nom'))} ist nach MEGAs Rechnung hier trotzdem am besten – sie wird sonst später noch teurer.`;
}

/** Warum war die gespielte Karte schlechter? Nur wenn sich ein klarer Grund finden lässt. */
function whyWorse(v: GameState, me: number, played: CardId, best: CardId): string | null {
  const c = v.contract!;
  const t = v.current!;
  if (c.kind === 'bettel' || c.kind === 'ramsch') return null;
  const { mates, enemies } = sides(v, me);
  if (!t.cards.length) {
    if (isTrump(played, c) && !isTrump(best, c)) return `Deine Trümpfe brauchst du später noch, um Stiche zu holen.`;
    if (rankOf(played) === '10' && pointsOf(best) < 10) return `Mit so vielen Augen anzuspielen ist riskant – sticht jemand, sind sie weg.`;
    return null;
  }
  const cards = t.cards;
  const winner = (t.leader + trickWinnerIndex(cards, c)) % 4;
  const playedWins = trickWinnerIndex([...cards, played], c) === cards.length;
  const bestWins = trickWinnerIndex([...cards, best], c) === cards.length;
  const pts = sumPoints(cards);
  if (!playedWins && bestWins && pts >= 4) return `Du hast den Stich mit ${pts} Augen liegen lassen.`;
  if (playedWins && mates.includes(winner) && !bestWins) return `Der Stich gehörte schon deinem Mitspieler – dein Stechen war unnötig.`;
  if (playedWins && bestWins && isTrump(played, c) && isTrump(best, c) && trumpPower(played, c) > trumpPower(best, c)) {
    return `Den Stich hättest du auch mit einem kleineren Trumpf bekommen – den großen hebst du dir besser auf.`;
  }
  if (!playedWins && pointsOf(played) > pointsOf(best) && (enemies.includes(winner) || !mates.includes(winner))) {
    return `Mit ${withArticle(played, 'dat')} gibst du ${pointsOf(played)} Augen her, die wahrscheinlich die Gegner bekommen.`;
  }
  if (!playedWins && !bestWins && mates.includes(winner) && pointsOf(best) > pointsOf(played)) {
    return `Der Stich gehört deinem Mitspieler – da hätten mehr Augen dazugehört.`;
  }
  return null;
}

function doubleReason(v: GameState, me: number, kind: 'kontra' | 're', good: boolean): string {
  const c = v.contract!;
  const hand = v.hands[me];
  const trumps = hand.filter((x) => isTrump(x, c)).length;
  const aces = hand.filter((x) => rankOf(x) === 'A' && !isTrump(x, c)).length;
  const what = `Du hast ${trumps} ${trumps === 1 ? 'Trumpf' : 'Trümpfe'} und ${aces} ${aces === 1 ? 'Sau' : 'Säue'}.`;
  if (kind === 'kontra') {
    return good
      ? `${what} Damit stehen die Chancen gut, dass der Spieler verliert – Kontra verdoppelt den Gewinn.`
      : `${what} Kontra verdoppelt auch den Verlust – dafür braucht es ein richtig starkes Blatt.`;
  }
  return good
    ? `${what} Gegen dieses Kontra gewinnst du sehr wahrscheinlich – Re verdoppelt noch einmal.`
    : `${what} Re lohnt sich nur, wenn du dir sehr sicher bist; sonst verdoppelt es den Verlust.`;
}

// =============================================================== Reizen

/** MEGAs Einschätzung der Ansage (optional mit einer bestimmten Ansage, die mitgerechnet werden soll). */
export function adviseBid(full: GameState, me: number, include?: Contract | null, opts: MegaOptions = {}): BidAdvice {
  const view = redactFor(full, me);
  const rng = opts.rng ?? createRng(seedOf(full, me));
  let bids: Contract[] = [];
  let evs: number[] = [];
  const strong = megaStrongOptions(full, me, opts);
  const best = chooseStrongBid(view, me, rng, {
    ...strong,
    extraBids: include ? [include] : [],
    onBidScores: (b, e) => {
      bids = b;
      evs = e;
    },
  });
  return { kind: 'bid', bids, evs, best, reason: bidReason(view, me, best) };
}

function bidReason(v: GameState, me: number, best: Contract | null): string {
  const hand = v.hands[me];
  if (!best) {
    const mustNot = !legalBids(v, me).includes(null);
    if (mustNot) return '';
    return `Mit diesem Blatt würdest du im Schnitt eher verlieren als gewinnen.`;
  }
  if (best.kind === 'hochzeit') return `Du hast nur einen Trumpf – mit einer Hochzeit sucht sich ein Mitspieler dazu.`;
  if (best.kind === 'bettel') return `Lauter kleine Karten: damit machst du sehr wahrscheinlich keinen einzigen Stich.`;
  if (best.kind === 'sie') return `Alle Ober und Unter – das ist unschlagbar.`;
  const trumps = hand.filter((x) => isTrump(x, best));
  const tops = trumps.filter((x) => rankOf(x) === 'O' || rankOf(x) === 'U').length;
  const aces = hand.filter((x) => rankOf(x) === 'A' && !isTrump(x, best)).length;
  const parts = [`${trumps.length} ${trumps.length === 1 ? 'Trumpf' : 'Trümpfe'}`];
  if (tops && best.kind !== 'wenz' && best.kind !== 'geier') parts.push(`davon ${tops} Ober/Unter`);
  if (aces) parts.push(`${aces} ${aces === 1 ? 'Sau' : 'Säue'}`);
  if (best.kind === 'sauspiel') return `Du hättest ${parts.join(', ')} – zusammen mit dem Partner, der die ${SUIT_NAMES[best.suit]}-Sau hat, reicht das.`;
  return `Du hättest ${parts.join(', ')} – damit gewinnst du auch allein.`;
}

/** Bewertung der eigenen Ansage. */
export function judgeBid(advice: BidAdvice, full: GameState, me: number, played: Contract | null): Feedback {
  const view = redactFor(full, me);
  const evOf = (b: Contract | null) => {
    if (!b) return 0;
    const i = advice.bids.findIndex((x) => sameContract(x, b));
    return i >= 0 ? advice.evs[i] : null;
  };
  const tarif = view.tarif ?? DEFAULT_TARIF;
  const name = (b: Contract | null) => (b ? contractName(b) : '„weiter“');
  const bestEv = evOf(advice.best) ?? 0;
  const mine = evOf(played);
  if (sameContract(played, advice.best)) {
    const lines = [advice.reason].filter(Boolean);
    if (played) lines.push(`Erwartet: ${signed(bestEv)}.`);
    return { grade: 'top', cost: 0, title: `${played ? contractName(played) : 'Weiter'} – genau wie MEGA.`, lines };
  }
  const stake = played && isSoloLike(played) ? tarif.solo : advice.best && isSoloLike(advice.best) ? tarif.solo : tarif.sauspiel;
  const cost = mine === null ? null : Math.max(0, bestEv - mine);
  const grade = cost === null ? 'info' : gradeFor(cost, stake);
  const lines: string[] = [];
  lines.push(advice.best ? `MEGA hätte ${contractName(advice.best)} gespielt. ${advice.reason}` : `MEGA hätte „weiter“ gesagt. ${advice.reason}`);
  if (mine !== null && played) lines.push(`Erwartet mit ${contractName(played)}: ${signed(mine)}${advice.best ? `, mit MEGAs Spiel: ${signed(bestEv)}` : ''}.`);
  if (!played && advice.best) lines.push(`Mit ${contractName(advice.best)} hättest du im Schnitt ${signed(bestEv)} bekommen.`);
  const title =
    grade === 'top'
      ? `${name(played)} ist praktisch genauso gut wie MEGAs Wahl (${name(advice.best)}).`
      : cost === null
        ? `MEGA hätte ${name(advice.best)} gewählt.`
        : `${GRADE_LABEL[grade]}: ${played ? contractName(played) : '„Weiter“'} kostet etwa ${centText(cost)}. MEGA: ${name(advice.best)}.`;
  return { grade, cost, title, lines };
}
