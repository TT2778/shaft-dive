import './styles.css';
import { ShaftDiveGame } from './game/ShaftDiveGame';

const canvas = document.getElementById('game-canvas');
const speedLinesCanvas = document.getElementById('speed-lines-canvas');
const diveButton = document.getElementById('dive-button');
const retryButton = document.getElementById('retry-button');
const pauseButton = document.getElementById('pause-button');
const resumeButton = document.getElementById('resume-button');
const pauseRestartButton = document.getElementById('pause-restart-button');

if (
  !(canvas instanceof HTMLCanvasElement) ||
  !(speedLinesCanvas instanceof HTMLCanvasElement) ||
  !(diveButton instanceof HTMLElement) ||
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
  retryButton,
  pauseButton,
  resumeButton,
  pauseRestartButton,
});

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    game.dispose();
  });
}
