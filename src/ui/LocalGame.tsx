import React, { useEffect, useRef, useState } from 'react';
import {
  Action,
  Advice,
  BotLevel,
  Feedback,
  GameState,
  MatchInfo,
  Rules,
  adviseBid,
  adviseCard,
  applyAction,
  chooseBotAction,
  createRng,
  dealGame,
  finishGame,
  judgeBid,
  judgeCardAction,
  judgeDouble,
  newMatch,
  sameContract,
  tipText,
} from '../engine';
import { GameTable } from './GameTable';
import { COACH_H, CoachBar, CoachDetail, CoachSummary } from './Coach';

const ME = 0;
const AI_DELAY = 650;
const STRONG_DELAY = 150;
const AFTER_TRICK_DELAY = 1800;
/** Trainingsmodus: so lange nach Beginn des eigenen Zugs rechnet MEGA vor (Animationen sollen erst fertig sein). */
const COACH_DELAY = 450;

interface State {
  match: MatchInfo;
  game: GameState;
}

/** Offline-Spiel: du gegen drei Computergegner. */
export function LocalGame({ name, rules, level, training, onExit }: { name: string; rules: Rules; level: BotLevel; training?: boolean; onExit: () => void }) {
  const [st, setSt] = useState<State>(() => {
    const match = newMatch(rules);
    return { match, game: dealGame(match, createRng(Date.now())) };
  });
  const game = st.game;
  const names = [name || 'Du', 'Sepp', 'Resi', 'Franz'];
  const coach = useCoach(game, !!training);

  useEffect(() => {
    if (game.phase === 'finished' || game.turn === ME) return;
    const afterTrick = game.phase === 'playing' && game.tricks.length > 0 && game.current?.cards.length === 0;
    // Der starke Computer rechnet selbst ein paar hundert Millisekunden, darum kürzer warten.
    const delay = afterTrick ? AFTER_TRICK_DELAY : level !== 'normal' ? STRONG_DELAY : AI_DELAY;
    const t = setTimeout(
      () => setSt((m) => ({ ...m, game: applyAction(m.game, chooseBotAction(m.game, m.game.turn, level)) })),
      delay,
    );
    return () => clearTimeout(t);
  }, [game, level]);

  const nextGame = () => {
    coach.reset();
    setSt((m) => {
      const match = finishGame(m.match, m.game);
      return { match, game: dealGame(match, createRng(Date.now() + match.gameNo)) };
    });
  };

  const onAction = (a: Action) => {
    if (training && a.player === ME) coach.judge(game, a);
    setSt((m) => ({ ...m, game: applyAction(m.game, a) }));
  };

  return (
    <GameTable
      game={game}
      me={ME}
      names={names}
      totals={st.match.totals}
      gameNo={st.match.gameNo}
      onAction={onAction}
      onNext={nextGame}
      onExit={onExit}
      coachBar={
        training ? (
          <CoachBar
            feedback={coach.feedback}
            tip={coach.tip}
            thinking={coach.thinking}
            judging={coach.judging}
            fresh={coach.fresh}
            canTip={coach.canTip}
            onTip={coach.showTip}
            onOpen={() => coach.setOpen(true)}
          />
        ) : undefined
      }
      coachHeight={COACH_H}
      tipCard={coach.tip && coach.advice?.advice.kind === 'card' ? coach.advice.advice.best : null}
      overlay={training && coach.open ? <CoachDetail feedback={coach.feedback} tip={coach.tip} onClose={() => coach.setOpen(false)} /> : undefined}
      resultExtra={training ? <CoachSummary log={coach.log} /> : undefined}
    />
  );
}

/**
 * Trainingsmodus: Sobald man dran ist, rechnet MEGA im Hintergrund vor (nur mit
 * der eigenen Sicht). Nach dem Zug wird damit sofort bewertet; auf Wunsch gibt es
 * vorher einen Tipp.
 */
function useCoach(game: GameState, enabled: boolean) {
  const [advice, setAdvice] = useState<{ game: GameState; advice: Advice } | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [tipFor, setTipFor] = useState<GameState | null>(null);
  const [thinking, setThinking] = useState(false);
  const [open, setOpen] = useState(false);
  const [log, setLog] = useState<Feedback[]>([]);
  /** MEGA bewertet gerade den letzten Zug. */
  const [judging, setJudging] = useState(false);
  /** Zählt jede neue Bewertung (damit die Leiste kurz aufleuchtet). */
  const [fresh, setFresh] = useState(0);
  const adviceRef = useRef(advice);
  adviceRef.current = advice;

  const myTurn = enabled && game.turn === ME && (game.phase === 'bidding' || game.phase === 'playing');
  const compute = (g: GameState): Advice => (g.phase === 'bidding' ? adviseBid(g, ME) : adviseCard(g, ME));
  const current = advice && advice.game === game ? advice : null;

  // Vorrechnen, solange der Mensch überlegt.
  useEffect(() => {
    if (!myTurn || current) return;
    const afterTrick = game.phase === 'playing' && game.tricks.length > 0 && game.current?.cards.length === 0;
    const t = setTimeout(() => setAdvice({ game, advice: compute(game) }), afterTrick ? 1500 : COACH_DELAY);
    return () => clearTimeout(t);
  }, [game, myTurn]);

  const record = (f: Feedback | null) => {
    setJudging(false);
    if (!f) return;
    setFeedback(f);
    setFresh((n) => n + 1);
    setLog((l) => [...l, f]);
  };

  /** Eigenen Zug bewerten (`before` = Stand vor dem Zug). */
  const judge = (before: GameState, a: Action) => {
    setTipFor(null);
    if (before.phase === 'hochzeit' && a.type === 'hochzeit') return;
    setJudging(true);
    if (a.type === 'kontra' || a.type === 're') {
      setTimeout(() => record(judgeDouble(before, ME, a.type)), 30);
      return;
    }
    const ready = adviceRef.current && adviceRef.current.game === before ? adviceRef.current.advice : null;
    // Kurz warten, damit die Karte erst auf den Tisch fliegt, dann rechnen.
    setTimeout(() => {
      if (a.type === 'bid') {
        let adv = ready?.kind === 'bid' ? ready : null;
        if (!adv || (a.contract && !adv.bids.some((b) => sameContract(b, a.contract)) && !sameContract(adv.best, a.contract))) {
          adv = adviseBid(before, ME, a.contract);
        }
        record(judgeBid(adv, before, ME, a.contract));
      } else if (a.type === 'play') {
        const adv = ready?.kind === 'card' ? ready : adviseCard(before, ME);
        record(judgeCardAction(adv, before, ME, a));
      } else record(null);
    }, 30);
  };

  const showTip = () => {
    if (current) {
      setTipFor(game);
      return;
    }
    setThinking(true);
    const g = game;
    setTimeout(() => {
      setAdvice({ game: g, advice: compute(g) });
      setTipFor(g);
      setThinking(false);
    }, 30);
  };

  const reset = () => {
    setLog([]);
    setFeedback(null);
    setJudging(false);
    setTipFor(null);
    setOpen(false);
  };

  const tip = myTurn && tipFor === game && current ? tipText(current.advice) : null;
  return { advice: current, feedback, tip, thinking, judging, fresh, canTip: myTurn, showTip, judge, open, setOpen, log, reset };
}
