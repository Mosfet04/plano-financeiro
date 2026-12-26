import { z } from "zod";

import { CATEGORY_ICONS } from "@/core/domain/budget/budget-category.entity";

/**
 * Os campos que a borda aceita, em reais e SEM valor padrão.
 *
 * O padrão fica em cada operação, com `.extend`. Aqui ele seria uma armadilha:
 * o MCP usa `.partial()` destes objetos para editar só o que mudou, e no Zod 4
 * um campo omitido com padrão volta preenchido. Trocar o orçamento de uma
 * categoria apagaria a cor, a ordem e o "inativa" dela.
 */

export const monthSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use o formato AAAA-MM")
  .describe("Mês, AAAA-MM");
export const dateSchema = z.iso.date().describe("Data, AAAA-MM-DD");
const monthNumber = z.number().int().min(1).max(12);
/** Taxas chegam como decimal (0.0766), não percentual. */
const rate = z.number().min(-1).max(10);
const money = (max: number) => z.number().min(0).max(max);

export const idSchema = z.string().min(1).max(100);

const paymentMethod = z
  .enum(["MEAL_CARD", "CASH"])
  .describe("MEAL_CARD = vale-alimentação (Swile); CASH = todo o resto, inclusive crédito e Pix");
const indexer = z
  .enum(["CDI_PCT", "PREFIXED", "IPCA_PLUS", "SELIC_PCT"])
  .describe(
    "CDI_PCT = % do CDI, PREFIXED = prefixado, IPCA_PLUS = IPCA + taxa, SELIC_PCT = % da Selic"
  );
const indexerValue = rate.describe("Decimal: 1.03 = 103% do CDI/Selic; 0.13 = 13% a.a.");

export const transactionFields = z.object({
  date: dateSchema.describe("Data da compra, AAAA-MM-DD"),
  description: z.string().trim().min(1).max(120),
  amount: z.number().positive().max(1_000_000).describe("Valor em reais, sempre positivo"),
  kind: z
    .enum(["EXPENSE", "EXTRA_INCOME", "GOAL"])
    .describe(
      "EXPENSE = gasto do mês, EXTRA_INCOME = entrada fora do salário, GOAL = pagamento de meta"
    ),
  categoryId: idSchema.nullable().describe("Obrigatório em EXPENSE"),
  goalId: idSchema.nullable().describe("Obrigatório em GOAL"),
  paymentMethod,
});

export const goalFields = z.object({
  name: z.string().trim().min(1).max(80),
  amount: money(10_000_000).describe("Valor em reais"),
  targetMonth: monthSchema
    .nullable()
    .describe("Mês da meta, AAAA-MM; nulo = sem data, fora da conta"),
  fundingSource: z
    .string()
    .trim()
    .max(120)
    .nullable()
    .describe("De onde sai o dinheiro, texto livre"),
  note: z.string().trim().max(500).nullable(),
  status: z.enum(["PLANNED", "DONE", "CANCELLED"]),
  sortOrder: z.number().int().min(0),
});

export const incomeFields = z.object({
  grossSalary: money(10_000_000).describe("Salário bruto mensal, em reais"),
  netSalary: money(10_000_000).describe("Salário líquido mensal, em reais"),
  annualRaise: rate.describe("Reajuste anual, decimal: 0.05 = 5%"),
  raiseMonth: monthNumber,
  mealCardMonthly: money(100_000).describe("Crédito mensal do VA, em reais"),
  thirteenthNet: money(10_000_000).describe("13º líquido, em reais"),
  thirteenthMonths: z.array(monthNumber).min(1).max(12),
  vacationBonus: money(10_000_000).describe("Abono de férias, em reais"),
  vacationMonth: monthNumber,
  plrGrossSalaries: z.number().min(0).max(24).describe("PLR em múltiplos do salário bruto"),
  plrMonth: monthNumber,
});

export const recurringItemFields = z.object({
  name: z.string().trim().min(1).max(80),
  direction: z.enum(["INCOME", "EXPENSE"]),
  group: z.enum(["HOUSING", "FIXED"]).describe("HOUSING = moradia, FIXED = outras contas fixas"),
  amount: money(1_000_000).describe("Valor mensal em reais"),
  dueDay: z.number().int().min(1).max(31).nullable(),
  startsOn: monthSchema.nullable().describe("Primeiro mês, AAAA-MM; nulo = desde sempre"),
  endsOn: monthSchema.nullable().describe("Último mês, AAAA-MM; nulo = não acaba"),
  active: z.boolean(),
  sortOrder: z.number().int().min(0),
});

export const categoryFields = z.object({
  name: z.string().trim().min(1).max(60),
  monthlyBudget: money(1_000_000).describe("Orçamento mensal em reais"),
  defaultPaymentMethod: paymentMethod,
  color: z.string().trim().min(1).max(20).describe("Token da paleta: chart-1 a chart-8"),
  icon: z.enum(CATEGORY_ICONS),
  active: z.boolean(),
  sortOrder: z.number().int().min(0),
});

export const financingFields = z.object({
  name: z.string().trim().min(1).max(80),
  principal: money(100_000_000).describe("Valor financiado, em reais"),
  termMonths: z.number().int().min(1).max(600),
  annualInterest: rate.describe("Juros ao ano, decimal: 0.0766 = 7,66%"),
  system: z.enum(["SAC", "PRICE"]),
  insuranceMonthly: money(100_000).describe("Seguros e taxas por mês, em reais"),
  firstInstallmentMonth: monthSchema,
  applyReferenceRate: z.boolean().describe("Corrigir o saldo devedor pela TR"),
  extraAmortizationEffect: z.enum(["SHORTEN_TERM", "REDUCE_INSTALLMENT"]),
});

export const investmentFields = z.object({
  name: z.string().trim().min(1).max(80),
  amount: money(100_000_000).describe("Valor atual em reais"),
  maturityDate: dateSchema.describe("Vencimento, AAAA-MM-DD"),
  indexer,
  indexerValue,
  taxExempt: z.boolean().describe("Isento de IR (LCI/LCA)"),
  instruction: z.string().trim().max(300).nullable().describe("O que fazer no vencimento"),
});

export const cashAccountFields = z.object({
  name: z.string().trim().min(1).max(80),
  balance: money(100_000_000).describe("Saldo em reais"),
  /** Nulo = o dinheiro não rende (conta corrente). */
  indexer: indexer.nullable().describe("Nulo = não rende (conta corrente)"),
  indexerValue,
  taxExempt: z.boolean(),
  checkedOn: dateSchema.describe("Data em que o saldo foi conferido, AAAA-MM-DD"),
});

export const yieldFields = z.object({
  mode: z.enum(["MANUAL", "CDI_LINKED"]),
  manualAnnualNet: rate.describe("Rendimento líquido ao ano no modo MANUAL, decimal"),
  cdiPercent: z.number().min(0).max(3).describe("1.0 = 100% do CDI"),
  incomeTaxRate: z.number().min(0).max(1).describe("Alíquota de IR, decimal"),
  accrueInvestments: z.boolean().describe("Corrigir as aplicações até o vencimento"),
});

export const reserveFields = z.object({
  effectiveFrom: monthSchema.describe("Vale a partir deste mês, AAAA-MM"),
  months: z.number().int().min(0).max(60).describe("Meses de custo de vida na reserva"),
});

export const fgtsFields = z.object({
  enabled: z.boolean(),
  balance: money(100_000_000).describe("Saldo do FGTS em reais"),
  /** 8% é o que a lei manda para CLT por prazo indeterminado. */
  depositRate: z.number().min(0).max(1).describe("Fração do bruto depositada: 0.08 = 8%"),
  annualYield: rate.describe("Rendimento ao ano, decimal"),
  /** No SFH são 24 meses. Zero significaria saque único. */
  withdrawalEveryMonths: z.number().int().min(0).max(120),
  firstWithdrawalMonth: monthSchema,
});

export const extraAmortizationFields = z.object({
  month: monthSchema,
  amount: money(10_000_000).describe("Valor em reais; o mesmo mês de novo sobrescreve"),
});

export const savingsBoostFields = z.object({
  startsOn: monthSchema.describe("Primeiro mês, AAAA-MM. Substitui o reforço dali para a frente"),
  endsOn: monthSchema.nullable().describe("Último mês, AAAA-MM; nulo = até mudar"),
  /** Reais; zero tira o reforço a partir de `startsOn`. */
  amount: money(1_000_000).describe("Reais por mês; zero tira o reforço a partir de startsOn"),
});

/** Reais na borda, como os outros formulários; vira centavos na operação. */
export const turnoverFields = z.object({
  month: monthSchema,
  balances: z
    .array(z.object({ accountId: idSchema, balance: money(100_000_000) }))
    .min(1)
    .max(50)
    .describe("Saldo de TODAS as contas de caixa, em reais, como aparece hoje no banco"),
  redeemedInvestmentIds: z
    .array(idSchema)
    .max(50)
    .describe("Aplicações vencidas cujo dinheiro já está dentro dos saldos"),
  fgtsBalance: money(100_000_000).nullable().describe("Saldo do FGTS em reais; nulo = não mexe"),
  note: z.string().trim().max(300).nullable(),
});
