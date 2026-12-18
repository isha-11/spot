export async function startApplierLoop(): Promise<void> {
  console.log('applier loop: not implemented');
  await new Promise<void>(() => {
    setInterval(() => {}, 60_000);
  });
}
