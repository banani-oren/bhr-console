// Repair 51 — "הורד דוח": one click → the דוח חיוב ללקוח as a real PDF file (same jsPDF generator as the e-mail attachment).
// No print window, no Paperless call, no e-mail, no DB write. Works from an installed PWA (iOS Safari / Android Chrome):
// Blob + <a download>, and a new tab where the `download` attribute is not supported.
import { loadBillingReport, type ReportEventInput } from '@/lib/billingReport'
import { generateBillingReportPdf } from '@/lib/billingReportPdf'
import { reportFileName } from '@/lib/billingReportShared'

export const MSG_REPORT_FAILED = 'לא ניתן להפיק את דוח החיוב כרגע — נסה שוב'

/** Saves bytes as a file. Returns nothing; throws only on programmer error. */
export function saveBlob(bytes: Uint8Array, fileName: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }))
  const canDownload = 'download' in HTMLAnchorElement.prototype
  if (canDownload) {
    const a = document.createElement('a')
    a.href = url
    a.download = fileName
    a.rel = 'noopener'
    document.body.appendChild(a)
    a.click()
    a.remove()
  } else {
    window.open(url, '_blank')
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

/** Builds + downloads the report of the given events (one client). Returns null on success or a Hebrew error. */
export async function downloadBillingReport(events: ReportEventInput[]): Promise<string | null> {
  try {
    const data = await loadBillingReport(events)
    const bytes = await generateBillingReportPdf(data)
    saveBlob(bytes, reportFileName(data.clientName, events.map((e) => e.invoice_number)))
    return null
  } catch {
    return MSG_REPORT_FAILED
  }
}
