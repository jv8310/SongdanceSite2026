-- A Stripe installment plan never holds more installments than it was sold
-- with (December 2026, C-316). Plans bought before the July 2026 cancel_at fix
-- had their final period billed short, then the rest of it a month later as a
-- separate invoice, and the recorder counted that second invoice as
-- installment N+1 ("4 of 3"). The recorder no longer does
-- (installment-schedule.ts, countsAsInstallment); this brings the rows it
-- already counted back to their plan length. The money figures were never
-- affected (collectedMinorOf and collectedGrossMinor cap at the plan length),
-- only the count shown on the orders and future-revenue pages.
--
-- Each row changed leaves an event with the count it had, so the change can
-- be read back (kind course.installment.count_capped).
INSERT INTO events (registration_id, kind, source, external_id, payload_json)
SELECT NULL,
       'course.installment.count_capped',
       'migration',
       'installments-capped-0117-' || id,
       json_object('course_registration_id', id,
                   'installments_paid_was', installments_paid,
                   'installments_total', installments_total)
  FROM course_registrations
 WHERE provider = 'stripe'
   AND installments_total > 1
   AND installments_paid > installments_total;

UPDATE course_registrations
   SET installments_paid = installments_total
 WHERE provider = 'stripe'
   AND installments_total > 1
   AND installments_paid > installments_total;
