import { Queue, Worker, type Job } from 'bullmq';
import type { AutomationSchedule, Prisma } from '@prisma/client';
import { getBullMQConnectionOptions, checkRedisConnection } from '../config/redis.js';
import { prisma } from '../config/prisma.js';
import { integrationAvailability } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { runBuyerDiscovery } from './discovery.service.js';
import { verifyBuyerRecord } from './verification.service.js';
import { analyzeBuyerWithGemini } from './ai.service.js';
import { generateReport } from './report.service.js';

const AUTOMATION_QUEUE_NAME = 'gei-buyer-automation';

let automationQueue: Queue | null = null;
let automationWorker: Worker | null = null;

export function scheduleToCron(schedule: AutomationSchedule): string | null {
  switch (schedule) {
    case 'DAILY':
      return '0 6 * * *';
    case 'WEEKLY':
      return '0 6 * * 1';
    case 'MONTHLY':
      return '0 6 1 * *';
    default:
      return null;
  }
}

async function appendRunLog(runId: string, step: number, stepLabel: string, message: string) {
  const run = await prisma.automationRun.findUnique({ where: { id: runId }, select: { logs: true } });
  const existing = Array.isArray(run?.logs) ? (run.logs as Array<Record<string, unknown>>) : [];
  existing.push({
    timestamp: new Date().toISOString(),
    step,
    stepLabel,
    message,
  });

  await prisma.automationRun.update({
    where: { id: runId },
    data: {
      currentStep: step,
      stepLabel,
      logs: existing as Prisma.InputJsonValue,
    },
  });
}

export async function executeAutomationPipeline(automationId: string, existingRunId?: string) {
  const automation = await prisma.automation.findUnique({ where: { id: automationId } });
  if (!automation) {
    throw new Error(`Automation ${automationId} not found`);
  }
  if (!automation.userId) {
    throw new Error('Legacy automation has no known owner and is restricted pending owner review');
  }

  const run =
    existingRunId
      ? await prisma.automationRun.update({
          where: { id: existingRunId },
          data: { status: 'RUNNING', startedAt: new Date() },
        })
      : await prisma.automationRun.create({
          data: {
            automationId: automation.id,
            status: 'RUNNING',
            startedAt: new Date(),
          },
        });

  try {
    await appendRunLog(run.id, 1, 'Parameters Loaded', `Target: ${automation.productName} in ${automation.targetCountry}`);
    await appendRunLog(run.id, 2, 'Starting Buyer Discovery', 'Preparing configured search providers');
    await appendRunLog(run.id, 3, 'Querying Search Providers', 'Executing the configured buyer-intent and market queries');
    await appendRunLog(run.id, 4, 'Extracting Public Source Evidence', 'Fetching public company pages and capturing source excerpts');
    await appendRunLog(run.id, 5, 'Classifying & Qualifying Candidates', 'Applying source evidence, company type, product relevance and country checks');

    const discovery = await runBuyerDiscovery({
      productName: automation.productName,
      productCategory: automation.productCategory ?? undefined,
      targetCountry: automation.targetCountry,
      targetCity: automation.targetCity ?? undefined,
      buyerType: automation.buyerType ?? undefined,
      industry: automation.industry ?? undefined,
      keywords: automation.keywords,
      maxResults: automation.maxBuyersPerRun,
      userId: automation.userId ?? undefined,
    });

    if (discovery.search.status === 'FAILED') {
      throw new Error(discovery.errorMessage || 'Discovery could not complete. Retry this run later.');
    }
    // Only evidence-qualified records may advance beyond manual review.
    const qualified = discovery.qualifiedBuyers.map(item => item.buyer);
    await appendRunLog(
      run.id,
      6,
      'Discovery, Extraction & Deduplication Complete',
      `Saved ${discovery.buyers.length} records via ${discovery.providerUsed}; skipped ${discovery.duplicatesCount} duplicates`,
    );

    let qualifiedCount = 0;

    await appendRunLog(run.id, 7, 'Verifying Buyer Records', `Checking website reachability & DNS MX for ${qualified.length} qualified candidates`);
    for (const buyer of qualified) {
      await verifyBuyerRecord(buyer.id, automation.userId ?? undefined);
    }

    if (automation.runAIAnalysis && integrationAvailability.gemini) {
      await appendRunLog(run.id, 8, 'Gemini AI Analysis & Scoring', 'Analyzing buyers with Google Gemini AI');
      for (const buyer of qualified) {
        try {
          const analysis = await analyzeBuyerWithGemini(buyer.id, automation.userId, automation.productName);
          if (analysis.overallScore >= 60) qualifiedCount++;
        } catch (err) {
          logger.warn({ buyerId: buyer.id, err }, 'AI analysis skipped for buyer during automation');
        }
      }
    } else {
      await appendRunLog(
        run.id,
        8,
        'AI Analysis Skipped',
        automation.runAIAnalysis ? 'GEMINI_API_KEY not configured; skipping AI scoring' : 'AI analysis disabled for this automation',
      );
      qualifiedCount = qualified.length;
    }

    await appendRunLog(run.id, 9, 'Aggregating Automation Results', `Finalized ${discovery.buyers.length} discovered buyers and ${discovery.duplicatesCount} duplicate skips`);
    await appendRunLog(run.id, 10, 'Buyer Records Confirmed in PostgreSQL', `${discovery.buyers.length} buyer records were saved by discovery`);

    let reportId: string | null = null;
    if (automation.generateReport) {
      await appendRunLog(run.id, 11, 'Generating Automation Report', 'Building PDF report');
      const report = await generateReport({
        userId: automation.userId,
        title: `${automation.name} — Automation Report`,
        reportType: 'BUYER_DISCOVERY',
        format: 'PDF',
        country: automation.targetCountry,
        productName: automation.productName,
      });
      reportId = report.id;
    }

    await appendRunLog(run.id, 12, 'Completed & Notification Sent', 'Automation pipeline finished successfully');

    const completedRun = await prisma.automationRun.update({
      where: { id: run.id },
      data: {
        status: 'COMPLETED',
        discoveredCount: discovery.buyers.length,
        duplicatesSkipped: discovery.duplicatesCount,
        qualifiedCount,
        reportId,
        completedAt: new Date(),
      },
    });

    await prisma.automation.update({
      where: { id: automation.id },
      data: {
        lastRunAt: new Date(),
        totalRuns: { increment: 1 },
        totalBuyers: { increment: discovery.buyers.length },
      },
    });

    await prisma.notification.create({
      data: {
        userId: automation.userId ?? null,
        type: 'AUTOMATION_COMPLETED',
        title: `Automation Completed: ${automation.name}`,
        message: `Saved ${qualified.length} qualified candidates and ${discovery.potentialBuyers.length} prospects for review (${discovery.duplicatesCount} duplicates skipped).`,
        link: '/automation',
      },
    });

    return completedRun;
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'Automation run failed';
    await prisma.automationRun.update({
      where: { id: run.id },
      data: {
        status: 'FAILED',
        errorMessage,
        completedAt: new Date(),
      },
    });

    await prisma.notification.create({
      data: {
        userId: automation.userId ?? null,
        type: 'AUTOMATION_FAILED',
        title: `Automation Failed: ${automation.name}`,
        message: errorMessage,
        link: '/automation',
      },
    });

    throw err;
  }
}

export async function initAutomationQueue(): Promise<boolean> {
  const redisCheck = await checkRedisConnection();
  if (!redisCheck.ok) {
    logger.warn({ error: redisCheck.error }, 'Redis unavailable — BullMQ worker not started; direct execution fallback enabled');
    return false;
  }

  const connection = getBullMQConnectionOptions();
  automationQueue = new Queue(AUTOMATION_QUEUE_NAME, { connection });
  automationWorker = new Worker(
    AUTOMATION_QUEUE_NAME,
    async (job: Job<{ automationId: string; runId?: string }>) => {
      await executeAutomationPipeline(job.data.automationId, job.data.runId);
    },
    { connection, concurrency: 2 },
  );

  automationWorker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err: err.message }, 'BullMQ automation job failed');
  });

  const scheduledAutomations = await prisma.automation.findMany({
    where: { status: 'ACTIVE', userId: { not: null }, cronExpression: { not: null } },
    select: { id: true, cronExpression: true },
  });
  for (const automation of scheduledAutomations) {
    if (!automation.cronExpression) continue;
    await automationQueue.upsertJobScheduler(
      `automation:${automation.id}`,
      { pattern: automation.cronExpression },
      { name: 'scheduled-buyer-pipeline', data: { automationId: automation.id }, opts: { attempts: 2, backoff: { type: 'exponential', delay: 5000 } } },
    );
  }

  await prisma.integrationConfig.updateMany({
    where: { providerKey: 'redis' },
    data: { isConfigured: true, isConnected: true, lastTestedAt: new Date(), lastError: null },
  });

  logger.info('BullMQ Automation Worker initialized');
  return true;
}

export async function syncAutomationSchedule(automationId: string): Promise<void> {
  if (!automationQueue) return;
  const automation = await prisma.automation.findUnique({ where: { id: automationId } });
  if (!automation) {
    await automationQueue.removeJobScheduler(`automation:${automationId}`);
    return;
  }
  if (automation.status !== 'ACTIVE' || automation.schedule === 'MANUAL' || !automation.cronExpression || !automation.userId) {
    await automationQueue.removeJobScheduler(`automation:${automationId}`);
    return;
  }
  await automationQueue.upsertJobScheduler(
    `automation:${automation.id}`,
    { pattern: automation.cronExpression },
    { name: 'scheduled-buyer-pipeline', data: { automationId: automation.id }, opts: { attempts: 2, backoff: { type: 'exponential', delay: 5000 } } },
  );
}

export async function enqueueAutomationRun(automationId: string) {
  const run = await prisma.automationRun.create({
    data: {
      automationId,
      status: 'QUEUED',
      stepLabel: 'Queued',
    },
  });

  if (automationQueue) {
    const job = await automationQueue.add(
      'run-buyer-pipeline',
      { automationId, runId: run.id },
      { attempts: 2, backoff: { type: 'exponential', delay: 5000 } },
    );
    await prisma.automationRun.update({
      where: { id: run.id },
      data: { bullJobId: job.id ?? null },
    });
    return { queuedVia: 'bullmq', run };
  }

  // Run asynchronously in-process when Redis is not running locally
  void executeAutomationPipeline(automationId, run.id).catch((err) => {
    logger.error({ err, automationId }, 'In-process automation execution error');
  });

  return { queuedVia: 'in_process', run };
}

export async function closeAutomationQueue(): Promise<void> {
  if (automationWorker) {
    await automationWorker.close();
    automationWorker = null;
  }
  if (automationQueue) {
    await automationQueue.close();
    automationQueue = null;
  }
}
