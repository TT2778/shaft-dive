import './styles.css';
import { ShaftDiveGame } from './game/ShaftDiveGame';

const canvas = document.getElementById('game-canvas');
const speedLinesCanvas = document.getElementById('speed-lines-canvas');
const diveButton = document.getElementById('dive-button');
const startButton = document.getElementById('start-button');
const retryButton = document.getElementById('retry-button');
const pauseButton = document.getElementById('pause-button');
const resumeButton = document.getElementById('resume-button');
const pauseRestartButton = document.getElementById('pause-restart-button');
const sensitivityButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>('.sens-btn'),
);

if (
  !(canvas instanceof HTMLCanvasElement) ||
  !(speedLinesCanvas instanceof HTMLCanvasElement) ||
  !(diveButton instanceof HTMLElement) ||
  !(startButton instanceof HTMLElement) ||
  !(retryButton instanceof HTMLElement) ||
  !(pauseButton instanceof HTMLElement) ||
  !(resumeButton instanceof HTMLElement) ||
  !(pauseRestartButton instanceof HTMLElement)
) {
  throw new Error('Failed to initialize SHAFT DIVE: required DOM nodes not found.');
}

const game = new ShaftDiveGame(speedLinesCanvas, {
  canvas,
  diveButton,
  startButton,
  retryButton,
  pauseButton,
  resumeButton,
  pauseRestartButton,
  sensitivityButtons,
});

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    game.dispose();
  });
}
