import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Feedback, Grade, GRADE_LABEL, cardName, centText } from '../engine';
import { CardView } from './CardView';
import { COLORS } from './theme';

/** Höhe der Trainingsleiste (für die Kartengrößen am Tisch). */
export const COACH_H = 54;

const GRADE_COLOR: Record<Grade, string> = {
  top: '#5cb85c',
  gut: '#9ccc65',
  ungenau: '#f2c14e',
  fehler: '#ef8a3c',
  patzer: '#e0453a',
  info: '#8ab4f8',
};

/** Leiste unter der Ansage: Tipp vor dem Zug, Bewertung danach. */
export function CoachBar({
  feedback,
  tip,
  thinking,
  judging,
  fresh,
  canTip,
  onTip,
  onOpen,
}: {
  feedback: Feedback | null;
  tip: string | null;
  thinking: boolean;
  judging?: boolean;
  fresh?: number;
  canTip: boolean;
  onTip: () => void;
  onOpen: () => void;
}) {
  // Neue Bewertung: Leiste kurz aufleuchten lassen, damit man sieht, dass sie neu ist.
  const [glow, setGlow] = useState(false);
  useEffect(() => {
    if (!fresh) return;
    setGlow(true);
    const t = setTimeout(() => setGlow(false), 1600);
    return () => clearTimeout(t);
  }, [fresh]);
  let dot = COLORS.muted;
  let label = 'Training';
  let text = 'MEGA schaut dir zu. Tippe auf „Tipp“, wenn du nicht weiterweißt.';
  if (thinking) text = 'MEGA überlegt …';
  else if (judging) text = 'MEGA bewertet deinen Zug …';
  else if (tip) {
    dot = GRADE_COLOR.info;
    label = 'Tipp';
    text = tip;
  } else if (feedback) {
    dot = GRADE_COLOR[feedback.grade];
    label = GRADE_LABEL[feedback.grade];
    text = feedback.title.replace(`${label}: `, '');
  }
  return (
    <View style={[styles.bar, glow && feedback && !tip ? { borderColor: GRADE_COLOR[feedback.grade], borderWidth: 2 } : null]} testID="coach-bar">
      <Pressable style={styles.barMain} onPress={onOpen} disabled={!feedback && !tip} testID="coach-open">
        <View style={[styles.dot, { backgroundColor: dot }]} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.barLabel, { color: dot }]}>{label}</Text>
          <Text style={styles.barText} numberOfLines={2}>
            {text}
          </Text>
        </View>
        {(feedback || tip) && !thinking && !judging ? <Text style={styles.more}>›</Text> : null}
      </Pressable>
      {canTip && !tip && (
        <Pressable onPress={onTip} style={styles.tipBtn} testID="coach-tip" disabled={thinking}>
          <Text style={styles.tipBtnText}>Tipp</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Ausführliche Erklärung (aufklappbar). */
export function CoachDetail({ feedback, tip, onClose }: { feedback: Feedback | null; tip: string | null; onClose: () => void }) {
  const fb = tip ? null : feedback;
  const order = fb?.cards ? fb.cards.map((_, i) => i).sort((a, b) => fb.values![b] - fb.values![a]) : [];
  return (
    <View style={styles.overlay}>
      <View style={styles.panel} testID="coach-detail">
        <ScrollView>
          {tip ? (
            <>
              <Text style={[styles.head, { color: GRADE_COLOR.info }]}>Tipp von MEGA</Text>
              <Text style={styles.line}>{tip}</Text>
            </>
          ) : fb ? (
            <>
              <Text style={[styles.head, { color: GRADE_COLOR[fb.grade] }]}>{GRADE_LABEL[fb.grade]}</Text>
              <Text style={styles.title}>{fb.title.replace(`${GRADE_LABEL[fb.grade]}: `, '')}</Text>
              {fb.played && fb.best && fb.played !== fb.best && (
                <View style={styles.compare}>
                  <View style={styles.compareCol}>
                    <CardView card={fb.played} width={64} />
                    <Text style={styles.small}>Deine Karte</Text>
                  </View>
                  <View style={styles.compareCol}>
                    <CardView card={fb.best} width={64} highlight />
                    <Text style={styles.small}>MEGAs Wahl</Text>
                  </View>
                </View>
              )}
              {fb.lines.map((l, i) => (
                <Text key={i} style={styles.line}>
                  {l}
                </Text>
              ))}
              {order.length > 1 && (
                <View style={{ marginTop: 10 }}>
                  <Text style={styles.small}>So schätzt MEGA jede Karte ein (Cent bis Spielende, aus deiner Sicht):</Text>
                  {order.map((i) => {
                    const card = fb.cards![i];
                    const v = Math.round(fb.values![i]);
                    return (
                      <Text key={card} style={[styles.row, card === fb.played && styles.rowMine]}>
                        {cardName(card)}: {v > 0 ? '+' : v < 0 ? '−' : '±'}
                        {Math.abs(v)}
                        {card === fb.best ? '  ★ MEGA' : ''}
                        {card === fb.played ? '  ← du' : ''}
                      </Text>
                    );
                  })}
                  <Text style={styles.hint}>Die Werte sind Schätzungen aus vielen durchgespielten Verteilungen und schwanken um ein paar Cent.</Text>
                </View>
              )}
            </>
          ) : null}
        </ScrollView>
        <Pressable onPress={onClose} style={styles.closeBtn} testID="coach-close">
          <Text style={styles.closeText}>Weiterspielen</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** Zusammenfassung im Ergebnis eines Spiels. */
export function CoachSummary({ log }: { log: Feedback[] }) {
  const rated = log.filter((f) => f.cost !== null);
  if (!rated.length) return null;
  const total = rated.reduce((a, f) => a + (f.cost ?? 0), 0);
  const good = rated.filter((f) => f.grade === 'top' || f.grade === 'gut').length;
  const worst = rated.reduce((a, f) => ((f.cost ?? 0) > (a.cost ?? 0) ? f : a), rated[0]);
  return (
    <View style={styles.summary} testID="coach-summary">
      <Text style={styles.summaryHead}>Training</Text>
      <Text style={styles.line}>
        {good} von {rated.length} Entscheidungen gut oder sehr gut · geschätzte Kosten zusammen etwa {centText(total)}.
      </Text>
      {(worst.cost ?? 0) >= 1 && <Text style={styles.small}>Teuerster Zug: {worst.title}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { height: COACH_H, marginHorizontal: 8, marginTop: 4, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(12,6,3,0.7)', borderRadius: 10, borderWidth: 1, borderColor: 'rgba(242,193,78,0.3)', paddingHorizontal: 8, alignSelf: 'center', width: '100%', maxWidth: 624 },
  barMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  barLabel: { fontSize: 11, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.5 },
  barText: { color: COLORS.text, fontSize: 13, lineHeight: 16 },
  more: { color: COLORS.muted, fontSize: 22, paddingHorizontal: 2 },
  tipBtn: { backgroundColor: COLORS.accent, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  tipBtnText: { color: '#1b1b1b', fontWeight: '800', fontSize: 14 },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: 16, zIndex: 60 },
  panel: { backgroundColor: '#2b1a0f', borderRadius: 14, padding: 18, width: '100%', maxWidth: 420, maxHeight: '90%', borderWidth: 1, borderColor: COLORS.accent },
  head: { fontSize: 22, fontWeight: '800', marginBottom: 4 },
  title: { color: COLORS.text, fontSize: 15, fontWeight: '700', marginBottom: 6 },
  line: { color: COLORS.text, fontSize: 15, marginVertical: 3, lineHeight: 21 },
  small: { color: COLORS.muted, fontSize: 13, marginTop: 4 },
  hint: { color: COLORS.muted, fontSize: 12, marginTop: 6, fontStyle: 'italic' },
  row: { color: COLORS.text, fontSize: 14, marginTop: 2 },
  rowMine: { color: COLORS.accent, fontWeight: '700' },
  compare: { flexDirection: 'row', justifyContent: 'center', gap: 24, marginVertical: 8 },
  compareCol: { alignItems: 'center' },
  closeBtn: { backgroundColor: COLORS.accent, borderRadius: 10, paddingVertical: 11, marginTop: 12, alignItems: 'center' },
  closeText: { color: '#1b1b1b', fontWeight: '800', fontSize: 16 },
  summary: { marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: 'rgba(242,193,78,0.25)' },
  summaryHead: { color: COLORS.accent, fontWeight: '800', fontSize: 15 },
});
