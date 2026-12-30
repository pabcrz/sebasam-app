import { AssignmentStatus, PaymentStatus, QuoteItemType, QuoteStatus, SettlementAgreementStatus, WorkOrderStatus } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireOperationalRole } from "@/lib/auth/session";
import { buildWeeklyPayrollReport, type PayrollItemInput, type RawWorkOrderForPayroll } from "@/features/payroll/domain";
import { getDashboardPeriodRanges } from "./period";
import { getEffectiveSettlementTotals } from "@/features/settlement-agreements/domain";
import { calculateDefaultPaymentDueDate, isNoteOverdue } from "@/features/work-orders/receivables-policy";
import type {
  DashboardPeriodKey,
  NextWorkQuote,
  NextWorkVehicle,
  OperationalDashboardSnapshot,
  PeriodMetrics,
  QueueMetrics,
  ReceivableCustomer,
  WeeklyPayrollEstimate,
} from "./types";

type ReceivableNote = {
  completedAt: Date | null;
  paymentDueDate: Date | null;
  quote: {
    customer: { id: string; name: string } | null;
    paymentDueDate: Date | null;
    subtotalCents: number | null;
    taxCents: number | null;
    totalCents: number | null;
    settlementAgreement: {
      id: string;
      status: SettlementAgreementStatus;
      settlementBaseCents: number;
      settlementTaxCents: number;
      settlementTotalCents: number;
    } | null;
  };
  paymentApplications: Array<{ amountCents: number }>;
};

export function aggregateReceivablesByCustomer(
  notes: ReceivableNote[],
  now = new Date(),
): ReceivableCustomer[] {
  const customers = new Map<string, ReceivableCustomer>();

  for (const note of notes) {
    const customer = note.quote.customer;
    if (!customer) continue;

    const totalCents = getEffectiveSettlementTotals(
      note.quote,
      note.quote.settlementAgreement,
    ).totalCents;
    const appliedCents = note.paymentApplications.reduce((sum, application) => sum + application.amountCents, 0);
    const pendingBalanceCents = Math.max(0, totalCents - appliedCents);
    if (pendingBalanceCents === 0) continue;

    const dueDate = note.paymentDueDate
      ?? note.quote.paymentDueDate
      ?? (note.completedAt ? calculateDefaultPaymentDueDate(note.completedAt) : null);
    const oldestUnpaidDate = dueDate ?? note.completedAt;
    const existing = customers.get(customer.id);
    const isOverdue = isNoteOverdue({ paymentDueDate: dueDate, pendingBalanceCents, now });

    customers.set(customer.id, {
      customerId: customer.id,
      customerName: customer.name,
      pendingBalanceCents: (existing?.pendingBalanceCents ?? 0) + pendingBalanceCents,
      overdueBalanceCents: (existing?.overdueBalanceCents ?? 0) + (isOverdue ? pendingBalanceCents : 0),
      oldestUnpaidDate: !existing?.oldestUnpaidDate || (oldestUnpaidDate && oldestUnpaidDate < existing.oldestUnpaidDate)
        ? oldestUnpaidDate
        : existing.oldestUnpaidDate,
      isOverdue: Boolean(existing?.isOverdue || isOverdue),
    });
  }

  return [...customers.values()].sort((left, right) => {
    if (left.isOverdue !== right.isOverdue) return left.isOverdue ? -1 : 1;
    const leftTime = left.oldestUnpaidDate?.getTime() ?? Number.POSITIVE_INFINITY;
    const rightTime = right.oldestUnpaidDate?.getTime() ?? Number.POSITIVE_INFINITY;
    if (leftTime !== rightTime) return leftTime - rightTime;
    if (left.pendingBalanceCents !== right.pendingBalanceCents) return right.pendingBalanceCents - left.pendingBalanceCents;
    return left.customerName.localeCompare(right.customerName, "es-MX");
  });
}

/** Money actually received in a period: payments marked PAID, grouped by capture date. */
export function sumCollectedPayments(range: { startDate: Date; endDate: Date }) {
  return prisma.payment.aggregate({
    _count: { _all: true },
    _sum: { amountCents: true },
    where: {
      status: PaymentStatus.PAID,
      reversedAt: null,
      createdAt: { gte: range.startDate, lt: range.endDate },
    },
  });
}

/** A sale whose quote is archived, cancelled or deleted is hidden from Notas, so nothing is owed on it. */
export const ACTIVE_SALE_QUOTE = {
  deletedAt: null,
  status: { notIn: ["REJECTED", "CANCELLED", "ARCHIVED"] satisfies QuoteStatus[] },
};

/**
 * Source of every receivable figure: completed work orders plus issued sale notes (which have
 * no work order), each with its active payment applications.
 */
export async function listReceivableNotes(): Promise<ReceivableNote[]> {
  const quote = {
    include: {
      customer: { select: { id: true, name: true } },
      settlementAgreement: true,
    },
  } as const;
  const paymentApplications = {
    where: {
      reversedAt: null,
      payment: { status: PaymentStatus.PAID, reversedAt: null },
    },
    select: { amountCents: true },
  } as const;

  const [workOrders, saleNotes] = await Promise.all([
    prisma.workOrder.findMany({
      where: {
        status: WorkOrderStatus.COMPLETED,
        quote: { customerId: { not: null } },
      },
      include: { quote, paymentApplications },
    }),
    prisma.payableNote.findMany({
      where: { kind: "SALE", status: "ISSUED", quote: { customerId: { not: null }, ...ACTIVE_SALE_QUOTE } },
      include: { quote, paymentApplications },
    }),
  ]);

  return [
    ...workOrders,
    // The query filters on the quote, so it is always there; a sale is delivered when issued.
    ...saleNotes.map((note) => ({ ...note, quote: note.quote!, completedAt: note.issuedAt })),
  ];
}

/** Quotes stored before a vehicle row existed keep their unit in the snapshot JSON. */
function vehicleFromSnapshot(snapshot: unknown): NextWorkVehicle | null {
  if (!snapshot || typeof snapshot !== "object") return null;
  const data = snapshot as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);
  const vehicle = {
    economicNumber: text(data.economicNumber),
    plate: text(data.plate),
    brand: text(data.brand),
    model: text(data.model),
  };
  return Object.values(vehicle).some(Boolean) ? vehicle : null;
}

export async function getOperationalDashboardSnapshot(now = new Date()): Promise<OperationalDashboardSnapshot> {
  await requireOperationalRole();

  const ranges = getDashboardPeriodRanges(now);

  // Approved quotes still waiting for a work order; shared by the count and the next-job lookup.
  const approvedUnassignedWhere = {
    deletedAt: null,
    status: QuoteStatus.APPROVED,
    OR: [
      { workOrder: null },
      { workOrder: { status: { notIn: [WorkOrderStatus.ASSIGNED, WorkOrderStatus.IN_PROGRESS, WorkOrderStatus.COMPLETED] } } },
    ],
  };

  const [draftQuotesCount, sentQuotesCount, approvedQuotesCount, activeExecutionCount, stoppedActiveCount, receivableNotes, oldestApprovedQuote] = await Promise.all([
    prisma.quote.count({
      where: {
        deletedAt: null,
        status: QuoteStatus.DRAFT,
        NOT: {
          workOrder: {
            status: {
              in: [WorkOrderStatus.ASSIGNED, WorkOrderStatus.IN_PROGRESS, WorkOrderStatus.COMPLETED],
            },
          },
        },
      },
    }),
    prisma.quote.count({ where: { deletedAt: null, status: QuoteStatus.SENT } }),
    prisma.quote.count({ where: approvedUnassignedWhere }),
    prisma.workOrder.count({
      where: {
        status: { in: [WorkOrderStatus.ASSIGNED, WorkOrderStatus.IN_PROGRESS] },
      },
    }),
    prisma.workOrder.count({
      where: {
        status: { in: [WorkOrderStatus.ASSIGNED, WorkOrderStatus.IN_PROGRESS] },
        onHoldAt: { not: null },
      },
    }),
    listReceivableNotes(),
    prisma.quote.findFirst({
      where: approvedUnassignedWhere,
      orderBy: [{ approvedAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        number: true,
        title: true,
        totalCents: true,
        approvedAt: true,
        customer: { select: { name: true } },
        vehicle: { select: { economicNumber: true, plate: true, brand: true, model: true } },
        vehicleSnapshot: true,
      },
    }),
  ]);

  const queues: QueueMetrics = {
    draftQuotesCount,
    sentQuotesCount,
    approvedQuotesCount,
    activeExecutionCount,
    stoppedActiveCount,
  };
  const receivables = aggregateReceivablesByCustomer(receivableNotes, now);

  // 2. Payments Collected per Period (grouped by createdAt for status=PAID)
  const [weekPayments, monthPayments, yearPayments] = await Promise.all([
    sumCollectedPayments(ranges.week),
    sumCollectedPayments(ranges.month),
    sumCollectedPayments(ranges.year),
  ]);

  // 3. Completed Work Orders per Period
  // Fetch all completed work orders within the broadest range (earliest start to latest end)
  const minStart = new Date(
    Math.min(
      ranges.week.startDate.getTime(),
      ranges.month.startDate.getTime(),
      ranges.year.startDate.getTime()
    )
  );
  const maxEnd = new Date(
    Math.max(
      ranges.week.endDate.getTime(),
      ranges.month.endDate.getTime(),
      ranges.year.endDate.getTime()
    )
  );

  const completedOrders = await prisma.workOrder.findMany({
    where: {
      status: WorkOrderStatus.COMPLETED,
      completedAt: {
        gte: minStart,
        lt: maxEnd,
      },
    },
    include: {
      quote: {
        include: {
          customer: true,
          vehicle: true,
          items: {
            orderBy: { sortOrder: "asc" },
          },
          sections: {
            where: { isAuthorized: true },
            orderBy: { sortOrder: "asc" },
            include: {
              items: {
                orderBy: { sortOrder: "asc" },
              },
            },
          },
        },
      },
      assignments: {
        where: { status: { not: AssignmentStatus.CANCELLED } },
        include: {
          worker: true,
        },
      },
    },
    orderBy: {
      completedAt: "desc",
    },
  });

  // Calculate Labor Billed and build RawWorkOrders
  function getLaborBilledCents(wo: (typeof completedOrders)[number]): number {
    const itemMap = new Map<string, PayrollItemInput>();
    for (const item of wo.quote.items) {
      if (item.type === QuoteItemType.LABOR) {
        itemMap.set(item.id, {
          id: item.id,
          type: item.type,
          description: item.description,
          quantity: Number(item.quantity),
          unitPriceCents: item.unitPriceCents == null ? null : Number(item.unitPriceCents),
          totalCents: item.totalCents == null ? null : Number(item.totalCents),
        });
      }
    }
    if (wo.quote.sections) {
      for (const section of wo.quote.sections) {
        for (const item of section.items) {
          if (item.type === QuoteItemType.LABOR) {
            itemMap.set(item.id, {
              id: item.id,
              type: item.type,
              description: item.description,
              quantity: Number(item.quantity),
              unitPriceCents: item.unitPriceCents == null ? null : Number(item.unitPriceCents),
              totalCents: item.totalCents == null ? null : Number(item.totalCents),
            });
          }
        }
      }
    }

    let sum = 0;
    for (const item of itemMap.values()) {
      if (item.totalCents != null) {
        sum += item.totalCents;
      } else if (item.unitPriceCents != null) {
        sum += Math.round(item.unitPriceCents * item.quantity);
      }
    }
    return sum;
  }

  function getMaterialsBilledCents(wo: (typeof completedOrders)[number]): number {
    const itemMap = new Map<string, PayrollItemInput>();
    for (const item of wo.quote.items) {
      if (
        item.type === QuoteItemType.MATERIAL ||
        item.type === QuoteItemType.REFACCIONES
      ) {
        itemMap.set(item.id, {
          id: item.id,
          type: item.type,
          description: item.description,
          quantity: Number(item.quantity),
          unitPriceCents: item.unitPriceCents == null ? null : Number(item.unitPriceCents),
          totalCents: item.totalCents == null ? null : Number(item.totalCents),
        });
      }
    }
    if (wo.quote.sections) {
      for (const section of wo.quote.sections) {
        for (const item of section.items) {
          if (
            item.type === QuoteItemType.MATERIAL ||
            item.type === QuoteItemType.REFACCIONES
          ) {
            itemMap.set(item.id, {
              id: item.id,
              type: item.type,
              description: item.description,
              quantity: Number(item.quantity),
              unitPriceCents: item.unitPriceCents == null ? null : Number(item.unitPriceCents),
              totalCents: item.totalCents == null ? null : Number(item.totalCents),
            });
          }
        }
      }
    }

    let sum = 0;
    for (const item of itemMap.values()) {
      if (item.totalCents != null) {
        sum += item.totalCents;
      } else if (item.unitPriceCents != null) {
        sum += Math.round(item.unitPriceCents * item.quantity);
      }
    }
    return sum;
  }

  function filterPeriodOrders(startDate: Date, endDate: Date) {
    return completedOrders.filter((wo) => {
      if (!wo.completedAt) return false;
      const t = wo.completedAt.getTime();
      return t >= startDate.getTime() && t < endDate.getTime();
    });
  }

  const weekOrders = filterPeriodOrders(ranges.week.startDate, ranges.week.endDate);
  const monthOrders = filterPeriodOrders(ranges.month.startDate, ranges.month.endDate);
  const yearOrders = filterPeriodOrders(ranges.year.startDate, ranges.year.endDate);

  const kpis: Record<DashboardPeriodKey, PeriodMetrics> = {
    week: {
      period: "week",
      rangeLabel: ranges.week.rangeLabel,
      startDate: ranges.week.startDate,
      endDate: ranges.week.endDate,
      completedWorkOrdersCount: weekOrders.length,
      completedLaborBilledCents: weekOrders.reduce((acc, wo) => acc + getLaborBilledCents(wo), 0),
      completedMaterialsBilledCents: weekOrders.reduce((acc, wo) => acc + getMaterialsBilledCents(wo), 0),
      collectedPaymentsCount: weekPayments._count._all,
      collectedPaymentsTotalCents: weekPayments._sum.amountCents ?? 0,
    },
    month: {
      period: "month",
      rangeLabel: ranges.month.rangeLabel,
      startDate: ranges.month.startDate,
      endDate: ranges.month.endDate,
      completedWorkOrdersCount: monthOrders.length,
      completedLaborBilledCents: monthOrders.reduce((acc, wo) => acc + getLaborBilledCents(wo), 0),
      completedMaterialsBilledCents: monthOrders.reduce((acc, wo) => acc + getMaterialsBilledCents(wo), 0),
      collectedPaymentsCount: monthPayments._count._all,
      collectedPaymentsTotalCents: monthPayments._sum.amountCents ?? 0,
    },
    year: {
      period: "year",
      rangeLabel: ranges.year.rangeLabel,
      startDate: ranges.year.startDate,
      endDate: ranges.year.endDate,
      completedWorkOrdersCount: yearOrders.length,
      completedLaborBilledCents: yearOrders.reduce((acc, wo) => acc + getLaborBilledCents(wo), 0),
      completedMaterialsBilledCents: yearOrders.reduce((acc, wo) => acc + getMaterialsBilledCents(wo), 0),
      collectedPaymentsCount: yearPayments._count._all,
      collectedPaymentsTotalCents: yearPayments._sum.amountCents ?? 0,
    },
  };

  // 4. Weekly Payroll Estimate
  const serializedWeekOrders: RawWorkOrderForPayroll[] = weekOrders.map((wo) => {
    const mapItem = (item: (typeof wo.quote.items)[number]): PayrollItemInput => ({
      id: item.id,
      type: item.type,
      description: item.description,
      quantity: Number(item.quantity),
      unitPriceCents: item.unitPriceCents == null ? null : Number(item.unitPriceCents),
      totalCents: item.totalCents == null ? null : Number(item.totalCents),
    });

    return {
      id: wo.id,
      number: wo.number,
      status: wo.status,
      completedAt: wo.completedAt,
      isSpecial: wo.isSpecial,
      specialAssigneeName: wo.specialAssigneeName,
      quote: {
        id: wo.quote.id,
        number: wo.quote.number,
        customer: wo.quote.customer ? { name: wo.quote.customer.name } : null,
        vehicle: wo.quote.vehicle
          ? {
              brand: wo.quote.vehicle.brand,
              model: wo.quote.vehicle.model,
              year: wo.quote.vehicle.year,
              plate: wo.quote.vehicle.plate,
            }
          : null,
        items: wo.quote.items.map(mapItem),
        sections: wo.quote.sections?.map((sec) => ({
          items: sec.items.map(mapItem),
        })),
      },
      assignments: wo.assignments.map((a) => ({
        workerId: a.workerId,
        status: a.status,
        worker: {
          id: a.worker.id,
          displayName: a.worker.displayName,
          workerKind: a.worker.workerKind,
          role: a.worker.role,
        },
      })),
    };
  });

  const weeklyPayrollReport = buildWeeklyPayrollReport(serializedWeekOrders, {
    startDate: ranges.week.startDate,
    endDate: ranges.week.endDate,
    rangeLabel: ranges.week.rangeLabel,
    isCurrentWeek: true,
  });

  const weeklyPayroll: WeeklyPayrollEstimate = {
    rangeLabel: ranges.week.rangeLabel,
    startDate: ranges.week.startDate,
    endDate: ranges.week.endDate,
    isCurrentWeek: true,
    totalWorkers: weeklyPayrollReport.totalWorkers,
    totalCompletedOrders: weeklyPayrollReport.totalCompletedOrders,
    estimatedCommissionsCents: weeklyPayrollReport.totalCommissionCents,
  };

  const nextWork: NextWorkQuote | null = oldestApprovedQuote
    ? {
        quoteId: oldestApprovedQuote.id,
        number: oldestApprovedQuote.number,
        title: oldestApprovedQuote.title,
        customerName: oldestApprovedQuote.customer?.name ?? null,
        totalCents: oldestApprovedQuote.totalCents,
        approvedAt: oldestApprovedQuote.approvedAt,
        vehicle: oldestApprovedQuote.vehicle ?? vehicleFromSnapshot(oldestApprovedQuote.vehicleSnapshot),
      }
    : null;

  return {
    generatedAt: now,
    queues,
    receivables,
    kpis,
    weeklyPayroll,
    nextWork,
  };
}
