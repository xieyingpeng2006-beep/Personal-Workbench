/** Reload only after the durable clear has finished successfully. */
export async function clearAndReload(clearData: () => Promise<void>, reload: () => void = () => location.reload()): Promise<void> {
  await clearData();
  reload();
}
