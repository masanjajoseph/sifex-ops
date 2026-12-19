'use client';

import * as React from 'react';
import { format, parseISO, isValid } from 'date-fns';
import { CalendarDays, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

interface DatePickerProps {
  value: string;
  onChange: (date: string) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  min?: string;
  required?: boolean;
}

export function DatePicker({
  value,
  onChange,
  placeholder = 'Pick a date',
  className,
  disabled = false,
  min,
  required = false,
}: DatePickerProps) {
  const [open, setOpen] = React.useState(false);
  const date = value && isValid(parseISO(value)) ? parseISO(value) : undefined;
  const earliest = min && isValid(parseISO(min)) ? parseISO(min) : undefined;
  const invalid = !!(date && earliest && date < earliest);
  function select(day?: Date) {
    if (!day || (earliest && day < earliest)) return;
    onChange(format(day, 'yyyy-MM-dd'));
    setOpen(false);
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          disabled={disabled}
          variant="outline"
          size="sm"
          aria-label={
            placeholder + (required ? ' (required)' : '') + (date ? ', ' + format(date, 'dd MMM yyyy') : '')
          }
          aria-invalid={invalid}
          className={cn(
            'h-11 w-full justify-start rounded-xl px-3 text-left text-sm font-medium',
            !date && 'text-muted-foreground',
            invalid && 'border-red-600',
            className
          )}
        >
          <CalendarDays className="shrink-0 text-[#d00020]" />
          {date ? format(date, 'dd MMM yyyy') : placeholder}
          <ChevronDown className="ml-auto opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={placeholder}
        className="w-[min(19rem,calc(100vw-1.5rem))] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto overscroll-contain rounded-2xl p-0 shadow-xl"
        align="start"
        side="bottom"
        collisionPadding={12}
      >
        <Calendar
          mode="single"
          required
          autoFocus
          selected={invalid ? undefined : date}
          defaultMonth={invalid ? earliest : (date ?? earliest)}
          startMonth={earliest}
          disabled={earliest ? { before: earliest } : undefined}
          onSelect={select}
        />
        <div className="flex justify-between border-t px-2 py-1">
          <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-[#d00020] dark:text-rose-400"
            disabled={!!min && format(new Date(), 'yyyy-MM-dd') < min}
            onClick={() => select(new Date())}
          >
            Today
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
