export async function startTurnLoop(): Promise<void> {
  console.log('turn loop: not implemented');
  await new Promise<void>(() => {
    setInterval(() => {}, 60_000);
  });
}
