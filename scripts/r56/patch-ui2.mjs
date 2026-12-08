import { patchFile } from './patch.mjs'
patchFile('src/components/TransactionDialog.tsx', [
[`import PaperlessEventActions, { type PaperlessLink } from '@/components/PaperlessEventActions'`,
 `import PaperlessEventActions, { type PaperlessLink } from '@/components/PaperlessEventActions'\nimport PaperlessReceiptActions from '@/components/PaperlessReceiptActions'`],
[`              paperless={{
                isAdmin: profile?.role === 'admin',`, `              paperless={{
                isAdmin: profile?.role === 'admin',
                role: profile?.role ?? null,`],
[`  paperless: {
    isAdmin: boolean
    deal: Transaction`, `  paperless: {
    isAdmin: boolean
    /** Repair 56: admin → receipt actions; administration → passive "ממתין להפקת חשבונית מס/קבלה". */
    role: string | null
    deal: Transaction`],
[`  const [receiptNumber, setReceiptNumber] = useState(event.receipt_number ?? '')`, `  const [receiptNumber, setReceiptNumber] = useState(event.receipt_number ?? '')
  // Repair 56: bumped after a payment date is saved on an invoiced row → opens "הפקת חשבונית מס/קבלה" (admin only).
  const [receiptSignal, setReceiptSignal] = useState(0)`],
[`    extra?: Record<string, unknown>,
  ) => {
    setSavingField(field)`, `    extra?: Record<string, unknown>,
  ): Promise<boolean> => {
    setSavingField(field)`],
[`      if (error) throw error
      onSaved()
    } catch (err) {
      console.error('BillingEventRow save error:', err)
      const isTimeout = err instanceof DOMException && err.name === 'AbortError'
      setRowError(isTimeout ? 'פג זמן — נסה שנית' : 'שגיאה בשמירה')
    } finally {`, `      if (error) throw error
      onSaved()
      return true
    } catch (err) {
      console.error('BillingEventRow save error:', err)
      const isTimeout = err instanceof DOMException && err.name === 'AbortError'
      setRowError(isTimeout ? 'פג זמן — נסה שנית' : 'שגיאה בשמירה')
      return false
    } finally {`],
[`                onBlur={() => {
                  if (receiptNumber !== (event.receipt_number ?? '')) {
                    void saveField('receipt_number', receiptNumber)
                  }
                }}
                placeholder={savingField === 'receipt_number' ? 'שומר...' : 'מספר חשבונית'}
              />`, `                onBlur={() => {
                  if (receiptNumber !== (event.receipt_number ?? '')) {
                    void saveField('receipt_number', receiptNumber)
                  }
                }}
                disabled={receiptLocked}
                title={receiptLocked ? 'חשבונית המס/קבלה הופקה מפייפרלס — לשינוי השתמש ב"בטל הפקה"' : undefined}
                placeholder={savingField === 'receipt_number' ? 'שומר...' : 'מספר חשבונית'}
              />`],
[`                onBlur={() => {
                  if (paymentDateActual !== (event.payment_date ?? '')) {
                    void saveField('payment_date', paymentDateActual)
                  }
                }}
                disabled={!event.receipt_number}
                title={!event.receipt_number ? 'יש להזין מספר חשבונית מס קבלה תחילה' : undefined}
              />
            </div>
          </div>`, `                onBlur={() => {
                  if (paymentDateActual !== (event.payment_date ?? '')) {
                    // Repair 56: on an invoiced row with no receipt, saving the date opens "הפקת חשבונית מס/קבלה" (admin).
                    const opensReceipt = !!paymentDateActual && paperless.role === 'admin' && event.status !== 'cancelled' && !!event.invoice_number && !event.receipt_number
                    void saveField('payment_date', paymentDateActual).then((ok) => { if (ok && opensReceipt) setReceiptSignal((n) => n + 1) })
                  }
                }}
                disabled={receiptLocked || (!event.receipt_number && !event.invoice_number)}
                title={receiptLocked
                  ? 'חשבונית המס/קבלה הופקה מפייפרלס — לשינוי השתמש ב"בטל הפקה"'
                  : !event.receipt_number && !event.invoice_number ? 'יש להפיק חשבון עסקה תחילה' : undefined}
              />
            </div>
          </div>
          <PaperlessReceiptActions
            showLabels
            role={paperless.role}
            event={event}
            deal={paperless.deal}
            link={paperless.link}
            siblings={paperless.siblings}
            serviceName={paperless.serviceName}
            onChanged={onSaved}
            onError={setRowError}
            openIssueSignal={receiptSignal}
          />`],
[`  const ILS = new Intl.NumberFormat('he-IL', {
    style: 'currency',
    currency: 'ILS',
    maximumFractionDigits: 0,
  })

  return (
    <Card className="p-3 space-y-3">`, `  const ILS = new Intl.NumberFormat('he-IL', {
    style: 'currency',
    currency: 'ILS',
    maximumFractionDigits: 0,
  })
  const receiptLocked = event.paperless_receipt_status === 'issued' || event.paperless_receipt_status === 'issuing' || event.paperless_receipt_status === 'unknown'

  return (
    <Card className="p-3 space-y-3">`],
])
