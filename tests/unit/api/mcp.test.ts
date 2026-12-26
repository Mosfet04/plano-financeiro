// @vitest-environment node
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createPlanMcpHandler, type McpMode } from "@/app/api/mcp/server";
import { DomainError, err, ok } from "@/core/domain/shared/result";
import { reais } from "@/core/domain/shared/money";
import { DeviceKind } from "@/core/domain/device/device.entity";
import { inMemoryContainer, PLAN_ID, TODAY } from "../../fixtures/in-memory-container";

const authenticate = vi.hoisted(() => vi.fn());
vi.mock("@/composition/container", () => ({
  buildContainer: () => ({ useCases: { devicePairing: { authenticate } } }),
}));

const WRITES = [
  "create_transactions",
  "update_transaction",
  "delete_transactions",
  "save_goal",
  "delete_goal",
  "resolve_pending_goal",
  "save_category",
  "save_recurring_item",
  "save_cash_account",
  "save_investment",
  "update_income",
  "update_financing",
  "update_fgts",
  "update_yield_policy",
  "set_reserve_target",
  "set_savings_boost",
  "set_extra_amortization",
  "delete_assumption",
  "settle_month",
  "reopen_month",
  "decide_suggestion",
];
const READS = [
  "get_overview",
  "get_month",
  "list_transactions",
  "get_projection",
  "list_goals",
  "get_assumptions",
  "get_history",
  "simulate_changes",
  "preview_transactions",
  "preview_month_turnover",
];

let world: ReturnType<typeof inMemoryContainer>;
let client: Client;
let handler: ReturnType<typeof createPlanMcpHandler>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  const [block] = result.content as Array<{ type: string; text: string }>;
  return { isError: result.isError === true, text: block!.text };
}

async function read(name: string, args: Record<string, unknown> = {}): Promise<Json> {
  const result = await call(name, args);
  if (result.isError) throw new Error(result.text);
  return JSON.parse(result.text);
}

async function connect(mode: McpMode) {
  handler = createPlanMcpHandler({ planId: PLAN_ID, container: world.container }, mode);
  client = new Client({ name: "teste", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("https://plano.test/api/mcp"), {
      fetch: (url, init) => handler.fetch(new Request(url, init)),
    })
  );
}

beforeEach(async () => {
  world = inMemoryContainer();
  await connect("conversation");
});
afterEach(async () => {
  await client.close();
  await handler.close();
});

const category = (name = "Mercado") =>
  [...world.categories.map.values()].find(
    (row) => row.planId === PLAN_ID && row.name.startsWith(name)
  ) ?? [...world.categories.map.values()][0]!;

const expense = (overrides: Record<string, unknown> = {}) => ({
  date: "2026-10-10",
  description: "Padaria",
  amount: 129.9,
  categoryId: category().id,
  ...overrides,
});

describe("POST /api/mcp", () => {
  const post = async (authorization?: string) => {
    const { POST } = await import("@/app/api/mcp/route");
    return POST(
      new NextRequest("https://plano.test/api/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(authorization ? { authorization } : {}),
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      })
    );
  };

  it.each([undefined, "Bearer ", "Basic dXNlcjpwYXNz"])(
    "%s → 401 sem tocar no banco",
    async (h) => {
      authenticate.mockClear();
      const response = await post(h);
      expect(response.status).toBe(401);
      expect(authenticate).not.toHaveBeenCalled();
    }
  );

  it("aceita conector e rotina; o token do relógio leva 401", async () => {
    authenticate.mockResolvedValue(err(new DomainError("DEVICE_UNAUTHORIZED", "não")));
    const response = await post("Bearer pfw_do-relogio");
    expect(response.status).toBe(401);
    expect(authenticate).toHaveBeenCalledWith(
      "pfw_do-relogio",
      DeviceKind.CONNECTOR,
      DeviceKind.AGENT
    );
  });

  it("o tipo do token decide: a rotina não enxerga nenhuma ferramenta que grava", async () => {
    const toolsWith = async (kind: DeviceKind) => {
      authenticate.mockResolvedValue(ok({ planId: PLAN_ID, kind }));
      return (await post("Bearer qualquer")).text();
    };
    const agent = await toolsWith(DeviceKind.AGENT);
    expect(agent).toContain("submit_review");
    expect(agent).not.toContain('create_transactions"');
    const connector = await toolsWith(DeviceKind.CONNECTOR);
    expect(connector).toContain("create_transactions");
    expect(connector).not.toContain("submit_review");
  });
});

describe("modo revisão (rotina mensal)", () => {
  beforeEach(async () => {
    await client.close();
    await handler.close();
    await connect("review");
  });

  it("lê e entrega, e chamar uma gravação pelo nome falha sem gravar", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([...READS, "submit_review"].sort());

    for (const name of WRITES) {
      const refused = await call(name, {}).then(
        (result) => result.isError,
        () => true
      );
      expect(refused, name).toBe(true);
    }
    expect(world.rows.map.size).toBe(0);
  });

  it("a revisão vira sugestão pendente, em centavos, sem mexer no plano", async () => {
    const before = await read("get_assumptions");
    const result = await read("submit_review", {
      summary: "Tudo certo.",
      suggestions: [
        {
          title: "Subir o reforço",
          rationale: "Sobrou.",
          change: { kind: "SET_SAVINGS_BOOST", startsOn: "2027-01", endsOn: null, amount: 300.5 },
        },
        { title: "Conferir gasto", rationale: "Parece dobrado.", change: { kind: "NOTE" } },
      ],
    });
    expect(result.suggestions[0].change.amount).toBe(300.5);
    expect(world.submitted[0]!.suggestions[0]).toMatchObject({
      status: "PENDING",
      change: { amount: 30_050 },
    });
    expect(await read("get_assumptions")).toEqual(before);
    expect((await read("get_overview")).pendingSuggestions).toHaveLength(2);
  });

  it("sugestão com id de outro plano derruba a revisão inteira", async () => {
    const result = await call("submit_review", {
      summary: "x",
      suggestions: [
        {
          title: "x",
          rationale: "x",
          change: { kind: "SET_CATEGORY_BUDGET", categoryId: "cat-alheia", monthlyBudget: 1 },
        },
      ],
    });
    expect(result.isError).toBe(true);
    expect(world.submitted).toHaveLength(0);
  });
});

describe("ferramentas", () => {
  it("lista todas, com as que gravam marcadas para pedir permissão", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([...READS, ...WRITES].sort());
    for (const tool of tools) {
      const writes = WRITES.includes(tool.name);
      expect(tool.annotations, tool.name).toMatchObject({
        readOnlyHint: !writes,
        destructiveHint: writes,
      });
    }
    expect(client.getInstructions()).toContain("espere o ok");
  });

  it("as leituras respondem, em reais, e cabem no limite do cliente", async () => {
    const overview = await read("get_overview");
    expect(overview.cashAccounts).toEqual([
      expect.objectContaining({ id: "acc-1", balance: 6300 }),
    ]);

    const assumptions = await read("get_assumptions");
    expect(assumptions.income.netSalary).toBe(world.state.income.netSalary / 100);
    expect(JSON.stringify(assumptions)).not.toContain("alheia");

    for (const [name, args] of [
      ["get_month", { includeTransactions: true }],
      ["list_goals", {}],
      ["get_history", {}],
      ["get_projection", { months: 84 }],
    ] as const) {
      const result = await call(name, args);
      expect(result.isError, `${name}: ${result.text.slice(0, 200)}`).toBe(false);
      expect(result.text.length, name).toBeLessThan(75_000);
    }
  });

  it("simular não grava", async () => {
    const before = await read("get_assumptions");
    const impact = await read("simulate_changes", {
      changes: [
        { kind: "SET_SAVINGS_BOOST", startsOn: "2027-01", endsOn: null, amount: 300 },
        { kind: "SET_CATEGORY_BUDGET", categoryId: category().id, monthlyBudget: 10 },
      ],
    });
    expect(impact).toHaveProperty("payoffMonthAfter");
    expect(await read("get_assumptions")).toEqual(before);
  });
});

describe("lançamentos", () => {
  it("a prévia não grava; o lançamento grava em centavos e volta em reais", async () => {
    const preview = await read("preview_transactions", { transactions: [expense()] });
    expect(preview).toMatchObject({ saved: false, possibleDuplicates: [], warnings: [] });
    expect(preview.transactions[0]).not.toHaveProperty("id");
    expect(world.rows.map.size).toBe(0);

    const created = await read("create_transactions", { transactions: [expense()] });
    expect(created.transactions[0]).toMatchObject({ amount: 129.9, kind: "EXPENSE" });
    const [row] = [...world.rows.map.values()];
    expect(row).toMatchObject({ amount: 12_990, planId: PLAN_ID, paymentMethod: "CASH" });
  });

  it("um item inválido derruba o lote inteiro e diz qual é", async () => {
    const result = await call("create_transactions", {
      transactions: [expense(), expense({ description: "Uber", categoryId: "cat-alheia" })],
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('Lançamento 2 ("Uber")');
    expect(world.rows.map.size).toBe(0);
  });

  it("reenviar o mesmo print não duplica; allowDuplicate libera só o item marcado", async () => {
    const batch = [expense(), expense({ description: "Farmácia", amount: 40 })];
    await read("create_transactions", { transactions: batch });

    const again = await call("create_transactions", { transactions: batch });
    expect(again.isError).toBe(true);
    expect(again.text).toContain("POSSIBLE_DUPLICATE");
    expect(world.rows.map.size).toBe(2);

    const partly = await call("create_transactions", {
      transactions: [{ ...batch[0], allowDuplicate: true }, batch[1]],
    });
    expect(partly.isError).toBe(true);

    await read("create_transactions", {
      transactions: [{ ...batch[0], allowDuplicate: true }],
    });
    expect(world.rows.map.size).toBe(3);
  });

  it("aponta repetido dentro do lote e parecido em data próxima", async () => {
    await read("create_transactions", { transactions: [expense()] });
    const preview = await read("preview_transactions", {
      transactions: [expense({ date: "2026-10-11" }), expense({ date: "2026-10-11" })],
    });
    expect(preview.possibleDuplicates).toEqual([
      expect.objectContaining({ position: 1, certainty: "mesmo valor, data próxima" }),
      expect.objectContaining({ position: 2, certainty: "mesmo valor, data próxima" }),
      expect.objectContaining({ position: 2, sameAsPosition: 1, certainty: "mesma data e valor" }),
    ]);
  });

  it("avisa de data no futuro e de ano provavelmente errado", async () => {
    const { warnings } = await read("preview_transactions", {
      transactions: [expense({ date: "2026-10-20" }), expense({ date: "2025-10-10" })],
    });
    expect(warnings[0]).toContain("futuro");
    expect(warnings[1]).toContain("Confira o ano");
  });

  it("editar muda só o que veio, e campo com nome errado é recusado", async () => {
    const created = await read("create_transactions", {
      transactions: [expense({ paymentMethod: "MEAL_CARD" })],
    });
    const { id } = created.transactions[0];

    const updated = await read("update_transaction", { id, amount: 99.99 });
    expect(updated.before.amount).toBe(129.9);
    expect(updated.after).toEqual({ ...updated.before, amount: 99.99 });

    expect((await call("update_transaction", { id, valor: 10 })).isError).toBe(true);
    expect(world.rows.map.get(id)!.amount).toBe(9_999);
  });

  it("corrige o valor de um gasto cuja categoria foi apagada", async () => {
    const created = await read("create_transactions", { transactions: [expense()] });
    const { id } = created.transactions[0];
    world.rows.map.set(id, { ...world.rows.map.get(id)!, categoryId: null });
    expect((await read("update_transaction", { id, amount: 50 })).after.amount).toBe(50);
  });

  it("apaga todos ou nenhum, e nunca o de outro plano", async () => {
    const created = await read("create_transactions", { transactions: [expense()] });
    const { id } = created.transactions[0];
    const foreign = { ...world.rows.map.get(id)!, id: "alheio", planId: "plan-2" };
    world.rows.map.set("alheio", foreign);

    expect((await call("delete_transactions", { ids: [id, "alheio"] })).isError).toBe(true);
    expect(world.rows.map.size).toBe(2);
    expect((await call("update_transaction", { id: "alheio", amount: 1 })).isError).toBe(true);

    const { deleted } = await read("delete_transactions", { ids: [id] });
    expect(deleted).toEqual([expect.objectContaining({ id, amount: 129.9 })]);
    expect([...world.rows.map.keys()]).toEqual(["alheio"]);
  });

  it("pagamento de meta fora do mês move a meta e avisa", async () => {
    const goal = [...world.goals.map.values()].find(
      (row) => row.planId === PLAN_ID && row.targetMonth !== null && row.targetMonth !== "2026-10"
    )!;
    const created = await read("create_transactions", {
      transactions: [expense({ kind: "GOAL", goalId: goal.id, categoryId: null })],
    });
    expect(created.warnings.join()).toContain(goal.name);
    expect(world.goals.map.get(goal.id)!.targetMonth).toBe("2026-10");
  });

  it("filtra por descrição sem acento e soma tudo mesmo com a lista cortada", async () => {
    await read("create_transactions", {
      transactions: [
        expense({ description: "Farmácia A", amount: 10 }),
        expense({ description: "Farmácia B", amount: 20.5 }),
        expense({ description: "Uber", amount: 30 }),
      ],
    });
    const found = await read("list_transactions", { search: "farmacia", limit: 1 });
    expect(found).toMatchObject({ count: 2, truncated: true });
    expect(found.transactions).toHaveLength(1);
    expect(found.totals.expensesCash).toBe(30.5);
  });
});

describe("premissas e metas", () => {
  it("editar o orçamento preserva cor, ícone, ordem e o resto", async () => {
    const before = { ...category(), color: "chart-5", icon: "gift", active: false, sortOrder: 7 };
    world.categories.map.set(before.id, before as never);

    await read("save_category", { id: before.id, monthlyBudget: 850.5 });
    expect(world.categories.map.get(before.id)).toEqual({
      ...before,
      monthlyBudget: reais(850.5),
    });
  });

  it("editar renda preserva os outros campos e mede o impacto", async () => {
    const before = world.state.income;
    const result = await read("update_income", { netSalary: 9000 });
    expect(world.state.income).toEqual({ ...before, netSalary: reais(9000) });
    expect(result.impact).toHaveProperty("payoffMonthAfter");
  });

  it("editar meta preserva mês e nota; criar sem valor explica o que falta", async () => {
    const goal = [...world.goals.map.values()][0]!;
    await read("save_goal", { id: goal.id, status: "DONE" });
    expect(world.goals.map.get(goal.id)).toEqual({ ...goal, status: "DONE" });

    const missing = await call("save_goal", { name: "Viagem" });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("amount");
  });

  it("recusa id de outro plano em cada tipo", async () => {
    for (const [name, args] of [
      ["save_category", { id: "cat-alheia", monthlyBudget: 1 }],
      ["save_goal", { id: "meta-alheia", amount: 1 }],
      ["delete_goal", { id: "meta-alheia" }],
      ["save_cash_account", { id: "acc-alheia", balance: 1 }],
      ["delete_assumption", { type: "cash_account", id: "acc-alheia" }],
      ["delete_assumption", { type: "category", id: "cat-alheia" }],
    ] as const) {
      const result = await call(name, args);
      expect(result.isError, name).toBe(true);
      expect(result.text, name).toContain("NOT_FOUND");
    }
    expect(world.cashAccounts.map.get("acc-alheia")!.balance).toBe(reais(6300));
  });

  it("saldo novo fica conferido hoje, com aviso; trocar o indexador exige a taxa", async () => {
    const result = await read("save_cash_account", { id: "acc-1", balance: 7000 });
    expect(world.cashAccounts.map.get("acc-1")).toMatchObject({
      balance: reais(7000),
      checkedOn: TODAY,
      indexer: "CDI_PCT",
      indexerValue: 1,
    });
    expect(result.warnings).toHaveLength(1);

    const missing = await call("save_cash_account", { id: "acc-1", indexer: "PREFIXED" });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("indexerValue");
  });

  it("reforço, amortização e exclusão gravam e devolvem o que mudou", async () => {
    await read("set_savings_boost", { startsOn: "2027-01", amount: 300 });
    expect(world.state.savingsBoosts).toEqual([expect.objectContaining({ amount: 30_000 })]);

    await read("set_extra_amortization", { month: "2027-03", amount: 1000 });
    const again = await read("set_extra_amortization", { month: "2027-03", amount: 500 });
    expect(again.before.amount).toBe(1000);
    expect(world.extras.size).toBe(1);

    const [extra] = [...world.extras.keys()];
    const gone = await read("delete_assumption", { type: "extra_amortization", id: extra });
    expect(gone.deleted).toMatchObject({ month: "2027-03", amount: 500 });
    expect(world.extras.size).toBe(0);
  });
});

describe("virada do mês", () => {
  it("confere, fecha, avisa em lançamento atrasado e reabre", async () => {
    const review = await read("preview_month_turnover", { month: "2026-09" });
    expect(review.accounts).toEqual([expect.objectContaining({ id: "acc-1", balance: 6300 })]);

    const balances = [{ accountId: "acc-1", balance: 9000 }];
    const preview = await read("preview_month_turnover", { month: "2026-09", balances });
    expect(preview.after.openingCash).toBe(9000);
    expect(world.closings.map.size).toBe(0);

    const settled = await read("settle_month", { month: "2026-09", balances });
    expect(settled.previousAccounts[0].balance).toBe(6300);
    expect(world.cashAccounts.map.get("acc-1")!.balance).toBe(reais(9000));

    const late = await read("preview_transactions", {
      transactions: [expense({ date: "2026-09-20" })],
    });
    expect(late.warnings.join()).toContain("set/2026 já está fechado");

    await read("reopen_month", { month: "2026-09" });
    expect(world.closings.map.size).toBe(0);
  });

  it("recusa fechar o mês corrente e saldo faltando", async () => {
    const balances = [{ accountId: "acc-1", balance: 1 }];
    expect((await call("settle_month", { month: "2026-10", balances })).text).toContain(
      "MONTH_NOT_OVER"
    );
    expect((await call("settle_month", { month: "2026-09" })).isError).toBe(true);
  });
});

it("erro inesperado não vaza a mensagem do banco", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  world.container.repos.plans.loadSnapshot = async () => {
    throw new Error("select segredo from plans");
  };
  const result = await call("get_assumptions");
  expect(result.isError).toBe(true);
  expect(result.text).not.toContain("segredo");
  log.mockRestore();
});
