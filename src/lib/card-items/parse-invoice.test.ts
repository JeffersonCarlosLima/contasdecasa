import { describe, expect, it } from "vitest";
import { parseOcrJson } from "@/lib/ocr/parse-response";
import { parseCsvInvoiceItems, parseInvoiceItems } from "./parse-invoice";

const L = (text: string, conf = 0.99) => ({ text, conf });

describe("parseInvoiceItems", () => {
  it("lê data, descrição e valor na mesma linha", () => {
    const r = parseInvoiceItems([L("15/11 MERCADO LIVRE*ABC 1.234,56")], "2026-12-02");
    expect(r).toEqual([
      expect.objectContaining({
        purchaseDate: "2026-11-15",
        description: "MERCADO LIVRE*ABC",
        amountCents: 123456,
        installmentNumber: null,
        selected: true,
      }),
    ]);
  });

  it("deduz o ano anterior quando o mês é depois do vencimento", () => {
    const r = parseInvoiceItems([L("20/12 LOJA X 10,00")], "2027-01-05");
    expect(r[0]!.purchaseDate).toBe("2026-12-20");
  });

  it("extrai parcela e tira da descrição", () => {
    const r = parseInvoiceItems([L("03/11 MAGAZINE LUIZA PARC 03/10 188,17")], "2026-12-02");
    expect(r[0]).toMatchObject({ description: "MAGAZINE LUIZA", installmentNumber: 3, installmentTotal: 10, amountCents: 18817 });
  });

  it("marca estorno e crédito como negativos", () => {
    const r = parseInvoiceItems([L("05/11 ESTORNO LOJA 50,00"), L("06/11 AJUSTE 20,00 CR"), L("07/11 OUTRO -5,00")], "2026-12-02");
    expect(r.map((x) => x.amountCents)).toEqual([-5000, -2000, -500]);
  });

  it("junta o valor quando vem na linha seguinte", () => {
    const r = parseInvoiceItems([L("10/11 PADARIA"), L("12,50")], "2026-12-02");
    expect(r).toHaveLength(1);
    expect(r[0]!.amountCents).toBe(1250);
  });

  it("não seleciona pagamento, saldo anterior e total; ignora linhas sem data", () => {
    const r = parseInvoiceItems(
      [L("Fatura Bradesco"), L("01/11 PAGAMENTO RECEBIDO 3.000,00"), L("01/11 SALDO ANTERIOR 10,00"), L("02/11 JUROS E ENCARGOS 4,00")],
      "2026-12-02",
    );
    expect(r.map((x) => x.selected)).toEqual([false, false, true]);
  });

  it("sinaliza baixa confiança", () => {
    expect(parseInvoiceItems([L("10/11 PADARIA 12,50", 0.5)], "2026-12-02")[0]!.lowConfidence).toBe(true);
  });

  it("descarta datas inválidas", () => {
    expect(parseInvoiceItems([L("31/02 LOJA 10,00")], "2026-12-02")).toEqual([]);
  });
});

describe("parseCsvInvoiceItems", () => {
  it("lê CSV de fatura Nubank cartão com parcelas, estorno e pagamento desmarcado", () => {
    const csv = [
      "date,category,title,amount",
      "2026-11-10,supermercado,Supermercado Exemplo,245.90",
      "2026-11-12,casa,Loja Exemplo - Parcela 2/10,188.17",
      "2026-11-14,outros,Estorno Loja Exemplo,-50.00",
      "2026-11-15,pagamento,Pagamento recebido,-1500.00",
    ].join("\n");

    const r = parseCsvInvoiceItems(new TextEncoder().encode(csv));
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    expect(r.items).toEqual([
      {
        purchaseDate: "2026-11-10",
        description: "Supermercado Exemplo",
        amountCents: 24590,
        installmentNumber: null,
        installmentTotal: null,
        selected: true,
        lowConfidence: false,
      },
      {
        purchaseDate: "2026-11-12",
        description: "Loja Exemplo",
        amountCents: 18817,
        installmentNumber: 2,
        installmentTotal: 10,
        selected: true,
        lowConfidence: false,
      },
      {
        purchaseDate: "2026-11-14",
        description: "Estorno Loja Exemplo",
        amountCents: -5000,
        installmentNumber: null,
        installmentTotal: null,
        selected: true,
        lowConfidence: false,
      },
      {
        purchaseDate: "2026-11-15",
        description: "Pagamento recebido",
        amountCents: -150000,
        installmentNumber: null,
        installmentTotal: null,
        selected: false,
        lowConfidence: false,
      },
    ]);
  });

  it("devolve needsMapping com headers e sample ignorando linhas de prólogo antes do cabeçalho real", () => {
    const csv = [
      "FATURA MENSAL BRADESCO;;",
      "Data Compra;Estabelecimento;Valor",
      "15/11/2026;Padaria Central;45,90",
    ].join("\n");
    const r = parseCsvInvoiceItems(new TextEncoder().encode(csv));
    expect(r).toEqual({
      ok: false,
      needsMapping: true,
      headers: ["Data Compra", "Estabelecimento", "Valor"],
      sample: [["15/11/2026", "Padaria Central", "45,90"]],
    });
  });

  it("lê CSV desconhecido quando recebe MappingConfig (mapeamento manual)", () => {
    const csv = [
      "Data Compra;Estabelecimento;Valor",
      "15/11/2026;Padaria Central;45,90",
      "16/11/2026;Loja X - Parcela 3/5;120,00",
      "17/11/2026;Pagamento efetuado;-500,00",
    ].join("\n");

    const r = parseCsvInvoiceItems(new TextEncoder().encode(csv), {
      separator: ";",
      headerSignature: ["Data Compra", "Estabelecimento", "Valor"],
      dateColumn: "Data Compra",
      dateFormat: "dd/mm/yyyy",
      descriptionColumns: ["Estabelecimento"],
      amountColumn: "Valor",
      decimal: ",",
    });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.items).toEqual([
      {
        purchaseDate: "2026-11-15",
        description: "Padaria Central",
        amountCents: 4590,
        installmentNumber: null,
        installmentTotal: null,
        selected: true,
        lowConfidence: false,
      },
      {
        purchaseDate: "2026-11-16",
        description: "Loja X",
        amountCents: 12000,
        installmentNumber: 3,
        installmentTotal: 5,
        selected: true,
        lowConfidence: false,
      },
      {
        purchaseDate: "2026-11-17",
        description: "Pagamento efetuado",
        amountCents: -50000,
        installmentNumber: null,
        installmentTotal: null,
        selected: false,
        lowConfidence: false,
      },
    ]);
  });

  it("retorna mensagem clara quando o CSV reconhecido não tem lançamentos", () => {
    const csv = "date,category,title,amount\n";
    const r = parseCsvInvoiceItems(new TextEncoder().encode(csv));
    expect(r).toEqual({
      ok: false,
      error: "Não encontramos lançamentos válidos no CSV da fatura. Lance os itens à mão.",
    });
  });
});

describe("parseInvoiceItems (layout colunar com box)", () => {
  it("reconstrói linhas pela geometria, ignora caixas laterais/subtotais e não empresta valor", () => {
    // Fixture anonimizada reproduzindo o padrão colunar em blocos separados (ex.: Bradesco PDF):
    // colunas da esquerda (Data, Histórico, Cidade) emitidas antes do bloco de valores à direita.
    const doc = parseOcrJson({
      pages: [
        {
          page: 2,
          lines: [
            // Bloco esquerdo
            { box: [126, 340, 177, 360], text: "06/11", conf: 1 },
            { box: [206, 340, 439, 360], text: "PAGTO ANTECIPADO PIX", conf: 1 },
            { box: [126, 393, 279, 413], text: "10/03 PARC.FACIL", conf: 1 },
            { box: [285, 393, 313, 413], text: "-", conf: 1 },
            { box: [315, 393, 363, 413], text: "09/10", conf: 1 },
            { box: [134, 419, 370, 439], text: "Encargos sobre parcelado", conf: 1 },
            { box: [486, 419, 542, 439], text: "09/10", conf: 1 },
            { box: [132, 488, 178, 508], text: "09/10", conf: 1 }, // linha sem valor na mesma faixa y
            { box: [126, 508, 283, 528], text: "14/04 LOJA EXEMPLO", conf: 1 },
            { box: [285, 508, 315, 528], text: "-", conf: 1 },
            { box: [320, 508, 366, 528], text: "08/18", conf: 1 },
            { box: [572, 508, 664, 528], text: "CIDADE A", conf: 1 },
            { box: [126, 531, 441, 551], text: "03/07 LOJA ONLINE*MERCADO05/06", conf: 1 },
            { box: [572, 531, 664, 551], text: "CIDADE B", conf: 1 },
            { box: [126, 560, 400, 580], text: "Total para TITULAR EXEMPLO", conf: 1 },

            // Bloco direito (valores + caixas laterais com R$ e %)
            { box: [893, 341, 982, 361], text: "1.786,15 -", conf: 1 },
            { box: [907, 394, 957, 414], text: "216,02", conf: 1 },
            { box: [1012, 394, 1090, 414], text: "Compras", conf: 1 },
            { box: [1110, 394, 1218, 414], text: "R$ 11.400,00", conf: 1 },
            { box: [1256, 394, 1350, 414], text: "R$ 9.422,16", conf: 1 },
            { box: [914, 419, 964, 439], text: "46,05", conf: 1 },
            { box: [1115, 431, 1211, 451], text: "R$ 2.280,00", conf: 1 },
            { box: [911, 508, 957, 528], text: "231,81", conf: 1 },
            { box: [1218, 508, 1272, 528], text: "12,50%", conf: 1 },
            { box: [921, 531, 959, 551], text: "31,41", conf: 1 },
            { box: [879, 560, 959, 580], text: "525,29", conf: 1 },
          ],
        },
      ],
    });

    const items = parseInvoiceItems(doc.lines, "2026-12-10");
    expect(items).toHaveLength(5);

    const selected = items.filter((i) => i.selected);
    const unselected = items.filter((i) => !i.selected);

    expect(unselected).toEqual([
      {
        purchaseDate: "2026-11-06",
        description: "PAGTO ANTECIPADO PIX",
        amountCents: -178615,
        installmentNumber: null,
        installmentTotal: null,
        selected: false,
        lowConfidence: false,
      },
    ]);

    expect(selected.map((i) => ({
      purchaseDate: i.purchaseDate,
      description: i.description,
      amountCents: i.amountCents,
      installmentNumber: i.installmentNumber,
      installmentTotal: i.installmentTotal,
    }))).toEqual([
      {
        purchaseDate: "2026-03-10",
        description: "PARC.FACIL",
        amountCents: 21602,
        installmentNumber: 9,
        installmentTotal: 10,
      },
      {
        purchaseDate: "2026-10-09",
        description: "Encargos sobre parcelado",
        amountCents: 4605,
        installmentNumber: null,
        installmentTotal: null,
      },
      {
        purchaseDate: "2026-04-14",
        description: "LOJA EXEMPLO CIDADE A",
        amountCents: 23181,
        installmentNumber: 8,
        installmentTotal: 18,
      },
      {
        purchaseDate: "2026-07-03",
        description: "LOJA ONLINE*MERCADO CIDADE B",
        amountCents: 3141,
        installmentNumber: 5,
        installmentTotal: 6,
      },
    ]);

    const sumSelected = selected.reduce((s, i) => s + i.amountCents, 0);
    expect(sumSelected).toBe(21602 + 4605 + 23181 + 3141);
  });
});
