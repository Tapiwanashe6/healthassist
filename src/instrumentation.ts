/** Runs once when a server starts (Next.js instrumentation). */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { checkDeployment } = await import("./instrumentation-node");
    await checkDeployment();
  }
}
