import React from 'react';
import { AppLayout } from '../components/layout/AppLayout';
import { SubscriptionsView } from '../components/subscriptions/SubscriptionsView';

export default function SubscriptionsPage() {
  return (
    <AppLayout>
      <SubscriptionsView />
    </AppLayout>
  );
}
