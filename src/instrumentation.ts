/**
 * Roda uma vez quando o servidor Next sobe. O import fica dentro do `if` do runtime Node para o
 * Next não tentar empacotar o `pg` para o runtime edge.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { scheduleFilePurge } = await import("./instrumentation-node");
    scheduleFilePurge();
  }
}
