export function createGame(name) {
  return {
    id: Date.now(),
    name: name,
    totalTime: 0,
    isPlaying: false,
    startTime: null,
    tasks: [],
    history: [],
    bgImage: null
  };
}