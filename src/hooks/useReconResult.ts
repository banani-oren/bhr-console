// Repair 86 — the matcher (expenseMatch.reconcileExpenses) on the loaded recon data. Extracted unchanged from ExpenseReconTab so the
// tab and the "בדוק מה חדש בפייפרלס" dialog can never disagree about a document's status.
import { useMemo } from 'react'
import { coveredMonths, reconcileExpenses, toCategoryRules, type RuleApproval } from '@/lib/expenseMatch'
import type { useReconData } from '@/lib/expenseReconData'
import { ownerTransfers } from '@/lib/movementEvidence'

export function useReconResult(data: ReturnType<typeof useReconData>) {
  const cats = useMemo(() => new Map((data.categoriesQ.data ?? []).map((c) => [c.id, c.name])), [data.categoriesQ.data])
  const covered = useMemo(() => coveredMonths(data.syncsQ.data ?? []), [data.syncsQ.data])
  // Repair 71 B1: business bank debits that arrived in the owner's private account (fingerprints: date, amount, אסמכתא)
  const owner = useMemo(() => ownerTransfers(data.movementsQ.data ?? [], data.fingerprintsQ.data ?? []), [data.movementsQ.data, data.fingerprintsQ.data])
  const result = useMemo(() => {
    if (!data.movementsQ.data || !data.expensesQ.data || !data.decisionsQ.data || !data.aliasesQ.data || !data.categoriesQ.data) return null
    return reconcileExpenses({
      movements: data.movementsQ.data.map((m) => ({ ...m, category: m.category_id ? cats.get(m.category_id) ?? null : null })),
      expenses: data.expensesQ.data, decisions: data.decisionsQ.data, aliases: data.aliasesQ.data, coveredMonths: covered,
      ownerTransferIds: new Set(owner.keys()),
      links: data.linksQ.data ?? [], seriesRules: data.rulesQ.data ?? [], // Repair 72
      categoryRules: data.categoryRulesQ.data ? toCategoryRules(data.categoryRulesQ.data, cats) : [], approvals: (data.approvalsQ.data ?? []) as RuleApproval[], // Repair 82
    })
  }, [data.movementsQ.data, data.expensesQ.data, data.decisionsQ.data, data.aliasesQ.data, data.categoriesQ.data, cats, covered, owner, data.linksQ.data, data.rulesQ.data, data.categoryRulesQ.data, data.approvalsQ.data])
  return { result, cats, owner }
}
