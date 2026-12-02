/**
 * Agenda a limpeza dos arquivos vencidos (comprovantes de 60 dias e notas de garantias terminadas):
 * uma passada 1 minuto depois da partida e depois a cada 6 horas. Sem cron nem serviço extra.
 */
export function scheduleFilePurge() {
  const run = async () => {
    try {
      const { purgeExpiredReceipts } = await import("@/lib/receipt-purge");
      const { purged, failed } = await purgeExpiredReceipts();
      if (purged > 0 || failed > 0) {
        console.log(`[arquivos] apagados: ${purged}, falhas: ${failed}`);
      }
    } catch (error) {
      console.error("[arquivos] limpeza falhou", error);
    }
  };

  setTimeout(run, 60_000).unref();
  setInterval(run, 6 * 60 * 60 * 1000).unref();
}
