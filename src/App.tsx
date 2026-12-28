import { useEffect } from 'react';
import { CommandDesk } from './components/CommandDesk';
import { ScenarioSelector } from './components/ScenarioSelector';
import { TelegraphFeed } from './components/TelegraphFeed';
import { TheaterMap } from './components/TheaterMap';
import { TopCommandBar } from './components/TopCommandBar';
import { SPEED_INTERVAL_MS } from './engine/clock';
import { useGameStore } from './store/useGameStore';

export function App() {
  const inGame = useGameStore((s) => s.inGame);
  const speed = useGameStore((s) => s.speed);
  const advanceTick = useGameStore((s) => s.advanceTick);
  const togglePause = useGameStore((s) => s.togglePause);

  // 15-minute simulation tick heartbeat driven by 5-speed cadence (PRD Section 2.1)
  useEffect(() => {
    if (!inGame) return;
    const intervalMs = SPEED_INTERVAL_MS[speed];
    if (intervalMs === null) return;

    const timer = window.setInterval(() => {
      advanceTick();
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [inGame, speed, advanceTick]);

  // Global Space key pause/resume handler
  useEffect(() => {
    if (!inGame) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName)) {
        return;
      }
      e.preventDefault();
      togglePause();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inGame, togglePause]);

  if (!inGame) {
    return <ScenarioSelector />;
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-terminal-bg text-terminal-text crt-surface overflow-hidden">
      <TopCommandBar />
      <main className="flex-1 min-h-0 grid grid-cols-[42%_32%_26%] overflow-hidden">
        <TheaterMap />
        <CommandDesk />
        <TelegraphFeed />
      </main>
    </div>
  );
}

export default App;
