/**
 * Roda uma vez quando o servidor Next sobe. Agenda a limpeza dos comprovantes vencidos (60 dias):
 * uma passada logo depois da partida e depois a cada 6 horas. Sem cron nem serviço extra.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const run = async () => {
    try {
      const { purgeExpiredReceipts } = await import("@/lib/receipt-purge");
      const { purged, failed } = await purgeExpiredReceipts();
      if (purged > 0 || failed > 0) {
        console.log(`[comprovantes] apagados: ${purged}, falhas: ${failed}`);
      }
    } catch (error) {
      console.error("[comprovantes] limpeza falhou", error);
    }
  };

  setTimeout(run, 60_000).unref();
  setInterval(run, 6 * 60 * 60 * 1000).unref();
}
