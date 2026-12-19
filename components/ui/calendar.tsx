'use client';

import * as React from 'react';
import { DayPicker } from 'react-day-picker';
import { cn } from '@/lib/utils';

export type CalendarProps = React.ComponentProps<typeof DayPicker>;

function Calendar({ className, classNames, showOutsideDays = true, ...props }: CalendarProps) {
  const arrow =
    'pointer-events-auto grid size-9 place-items-center rounded-full hover:bg-accent disabled:opacity-30';
  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      weekStartsOn={1}
      className={cn('relative w-full p-2 text-sm', className)}
      classNames={{
        months: 'relative',
        month: 'w-full',
        month_caption: 'flex h-10 items-center justify-center',
        caption_label: 'font-bold tracking-tight',
        nav: 'pointer-events-none absolute inset-x-0 top-0 flex h-10 items-center justify-between',
        button_previous: arrow,
        button_next: arrow,
        chevron: 'size-4 fill-current',
        month_grid: 'w-full table-fixed border-collapse',
        weekday: 'h-7 text-xs font-medium text-muted-foreground',
        day: 'p-0.5 text-center',
        day_button:
          'mx-auto grid aspect-square w-full max-w-10 place-items-center rounded-full hover:bg-accent focus-visible:outline-2 focus-visible:outline-[#d00020] disabled:cursor-not-allowed',
        selected: '[&>button]:bg-[#d00020] [&>button]:text-white [&>button]:font-bold',
        today: '[&>button]:ring-1 [&>button]:ring-rose-500',
        outside: 'text-muted-foreground',
        disabled: 'opacity-30',
        hidden: 'invisible',
        ...classNames,
      }}
      {...props}
    />
  );
}
Calendar.displayName = 'Calendar';
export { Calendar };
