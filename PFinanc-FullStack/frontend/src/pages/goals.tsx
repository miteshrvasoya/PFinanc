import React from 'react';
import { AppLayout } from '../components/layout/AppLayout';
import { GoalsView } from '../components/planning/PlanningViews';

export default function GoalsPage() {
  return (
    <AppLayout>
      <GoalsView />
    </AppLayout>
  );
}
