import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Platform } from 'react-native';
import { codeFromUrl, load, save } from './src/net/storage';
import { CardGallery } from './src/ui/CardGallery';
import { LocalGame } from './src/ui/LocalGame';
import { Menu, MenuChoice } from './src/ui/Menu';
import { OnlineGame } from './src/ui/OnlineGame';
import { RulesScreen } from './src/ui/RulesScreen';
import { BotLevel, Rules, isBotLevel, normalizeRules } from './src/engine';
import { setSoundEnabled } from './src/ui/sound';

function loadRules(): Rules {
  try {
    return normalizeRules(JSON.parse(load('schafkopf.rules') || '{}'));
  } catch {
    return normalizeRules({});
  }
}

const showGallery = Platform.OS === 'web' && typeof location !== 'undefined' && location.search.includes('karten');

export default function App() {
  const [name, setNameState] = useState(() => load('schafkopf.name'));
  const [screen, setScreen] = useState<MenuChoice | null>(null);
  const setName = (n: string) => {
    setNameState(n);
    save('schafkopf.name', n);
  };
  const [rules, setRulesState] = useState<Rules>(loadRules);
  const setRules = (r: Rules) => {
    setRulesState(r);
    save('schafkopf.rules', JSON.stringify(r));
  };
  const [sound, setSoundState] = useState(() => {
    const on = load('schafkopf.sound') !== '0';
    setSoundEnabled(on);
    return on;
  });
  const setSound = (on: boolean) => {
    setSoundState(on);
    setSoundEnabled(on);
    save('schafkopf.sound', on ? '1' : '0');
  };
  const [level, setLevelState] = useState<BotLevel>(() => {
    const l = load('schafkopf.level');
    return isBotLevel(l) ? l : 'normal';
  });
  const setLevel = (l: BotLevel) => {
    setLevelState(l);
    save('schafkopf.level', l);
  };
  const [training, setTrainingState] = useState(() => load('schafkopf.training') === '1');
  const setTraining = (on: boolean) => {
    setTrainingState(on);
    save('schafkopf.training', on ? '1' : '0');
  };
  const exit = () => setScreen(null);

  let content;
  if (showGallery) content = <CardGallery />;
  else if (!screen) content = <Menu name={name} setName={setName} initialCode={codeFromUrl()} rules={rules} sound={sound} setSound={setSound} level={level} setLevel={setLevel} training={training} setTraining={setTraining} onChoose={setScreen} />;
  else if (screen.kind === 'rules') content = <RulesScreen rules={rules} setRules={setRules} onBack={exit} />;
  else if (screen.kind === 'local') content = <LocalGame name={name.trim()} rules={rules} level={level} training={training} onExit={exit} />;
  else content = <OnlineGame name={name.trim()} mode={screen} rules={rules} onExit={exit} />;

  return (
    <>
      {content}
      <StatusBar style="light" />
    </>
  );
}
