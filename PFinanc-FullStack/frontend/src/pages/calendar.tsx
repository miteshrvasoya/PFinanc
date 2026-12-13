import React from 'react';
import { AppLayout } from '../components/layout/AppLayout';
import { CalendarView } from '../components/planning/PlanningViews';

export default function CalendarPage() {
  return (
    <AppLayout>
      <CalendarView />
    </AppLayout>
  );
}
