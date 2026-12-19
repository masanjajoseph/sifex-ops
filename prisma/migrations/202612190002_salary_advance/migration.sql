ALTER TABLE staff_requests DROP CONSTRAINT staff_requests_kind_check,
 ADD CONSTRAINT staff_requests_kind_check CHECK(kind IN ('LEAVE','LOAN','PETTY_CASH','PAYMENT','SALARY_ADVANCE')),
 ADD COLUMN repayment text;
