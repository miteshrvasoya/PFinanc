import React from 'react';
import { AppLayout } from '../components/layout/AppLayout';
import { InsuranceView } from '../components/planning/PlanningViews';

export default function InsurancePage() {
  return (
    <AppLayout>
      <InsuranceView />
    </AppLayout>
  );
}
