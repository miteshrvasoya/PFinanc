import express from 'express';
import cors from 'cors';
import { runMigrations } from './database/migrate.js';
import { runSystemSeed } from './database/seed-system.js';
import { config } from './config/env.js';
import { errorHandler } from './middleware/errorHandler.js';
import { requestLogger } from './middleware/requestLogger.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { householdRoutes } from './modules/households/households.routes.js';
import { accountRoutes } from './modules/accounts/accounts.routes.js';
import { transactionRoutes } from './modules/transactions/transactions.routes.js';
import { transferRoutes } from './modules/transfers/transfers.routes.js';
import { categoryRoutes } from './modules/categories/categories.routes.js';
import { importRoutes } from './modules/imports/imports.routes.js';
import { dashboardRoutes } from './modules/dashboard/dashboard.routes.js';
import { analyticsRoutes } from './modules/analytics/analytics.routes.js';
import { investmentsRouter } from './modules/investments/investments.routes.js';
import { onboardingRoutes } from './modules/onboarding/onboarding.routes.js';
import { classificationRoutes } from './modules/classification/classification.routes.js';
import { preciousMetalsRoutes } from './modules/precious-metals/preciousMetals.routes.js';
import { physicalAssetsRoutes } from './modules/physical-assets/physicalAssets.routes.js';
import { invitationsRoutes } from './modules/invitations/invitations.routes.js';
import { statementImportsRoutes } from './modules/statement-imports/statementImports.routes.js';
import { aiAdvisorRouter } from './modules/ai-advisor/aiAdvisor.routes.js';
import { angelOneRouter } from './modules/angelone/angelOne.routes.js';
import { AngelOneScheduler } from './modules/angelone/angelOneScheduler.js';
import { reportsRouter } from './modules/reports/reports.routes.js';
import { subscriptionsRouter } from './modules/subscriptions/subscriptions.routes.js';
import { SubscriptionsScheduler } from './modules/subscriptions/subscriptions.scheduler.js';
import { insuranceRouter, goalsRouter, cardsRouter, calendarRouter, healthRouter } from './modules/planning/planning.routes.js';
import { PlanningScheduler } from './modules/planning/planning.scheduler.js';
import { taxRouter } from './modules/tax/tax.routes.js';
import { voiceRouter } from './modules/voice/voice.routes.js';
import { auditRouter } from './modules/audit/audit.routes.js';
import { receiptsRouter } from './modules/receipts/receipts.routes.js';
import { legacyRouter } from './modules/legacy/legacy.routes.js';
import { notificationsRouter } from './modules/notifications/notifications.routes.js';
import { ReportsScheduler } from './modules/reports/reports.scheduler.js';
import { signalsRouter, watchlistRouter } from './modules/signals/signals.routes.js';
import { SignalsScheduler } from './modules/signals/signalsScheduler.js';
import { mcpManagementRouter } from './modules/mcp/mcp.routes.js';
import { handleMcpRequest } from './modules/mcp/mcpHttp.js';
import { automationRouter } from './modules/automation/automation.routes.js';
import vaultRoutes from './modules/vault/vault.routes.js';
import { loansRouter } from './modules/loans/loans.routes.js';
import { budgetsRouter } from './modules/budgets/budgets.routes.js';
import { rentRouter } from './modules/rent/rent.routes.js';
import { splitsRouter } from './modules/splits/splits.routes.js';
import { AIAdvisorScheduler } from './modules/ai-advisor/aiAdvisor.scheduler.js';

export const app = express();

// Middleware
app.use(cors({
  origin: config.corsOrigin,
  credentials: true,
}));
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// Global Request Logger
app.use(requestLogger);

// Health Check
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    service: 'pfinanc-backend-api',
  });
});

// Mount Module Routes
app.use('/api/auth', authRoutes);
app.use('/api/households', householdRoutes);
app.use('/api/accounts', accountRoutes);
app.use('/api/transactions', transactionRoutes);
app.use('/api/transfers', transferRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/imports', importRoutes);
app.use('/api/statement-imports', statementImportsRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/investments', investmentsRouter);
app.use('/api/onboarding', onboardingRoutes);
app.use('/api/classification', classificationRoutes);
app.use('/api/physical-assets', physicalAssetsRoutes);
app.use('/api/precious-metals', preciousMetalsRoutes);
app.use('/api/invitations', invitationsRoutes);
app.use('/api/ai-advisor', aiAdvisorRouter);
app.use('/api/automation', automationRouter);
app.use('/api/vault', vaultRoutes);
app.use('/api/loans', loansRouter);
app.use('/api/budgets', budgetsRouter);
app.use('/api/rent', rentRouter);
app.use('/api/mcp', mcpManagementRouter);
app.use('/api/integrations/angelone', angelOneRouter);
app.use('/api/signals', signalsRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/subscriptions', subscriptionsRouter);
app.use('/api/voice', voiceRouter);
app.use('/api/receipts', receiptsRouter);
app.use('/api/audit', auditRouter);
app.use('/api/insurance', insuranceRouter);
app.use('/api/goals', goalsRouter);
app.use('/api/cards', cardsRouter);
app.use('/api/calendar', calendarRouter);
app.use('/api/health-score', healthRouter);
app.use('/api/tax', taxRouter);
app.use('/api/legacy', legacyRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/watchlist', watchlistRouter);

// MCP server endpoint for external AI assistants (Claude, ChatGPT, ...). Auth is its own access token, not the app JWT.
app.all('/mcp', handleMcpRequest);
app.all('/mcp/t/:token', handleMcpRequest);
app.use('/api/splits', splitsRouter);

// Error Handler
app.use(errorHandler);

if (process.env.NODE_ENV !== 'test') {
  const PORT = config.port || 5000;

  (async () => {
    try {
      console.log('Initializing database on startup...');
      await runMigrations();
      await runSystemSeed();

      app.listen(PORT, '0.0.0.0', () => {
        console.log(`PFinanc Backend API server listening on http://0.0.0.0:${PORT}`);
        AIAdvisorScheduler.start();
        AngelOneScheduler.start();
        SignalsScheduler.start();
        ReportsScheduler.start();
        SubscriptionsScheduler.start();
        PlanningScheduler.start();
      });
    } catch (err) {
      console.error('Failed to initialize database on startup:', err);
      process.exit(1);
    }
  })();
}
