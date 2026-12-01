import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { PaymentService } from '@/services/payment/PaymentService';
import { RazorpayProvider } from '@/services/payment/providers/RazorpayProvider';
import { PaymentRepository } from '@/services/payment/PaymentRepository';
import { prisma } from '@/lib/prisma';

export async function POST() {
  try {
    const session = await auth();
    const role = (session?.user as any)?.role?.toUpperCase();
    if (!session?.user || role !== 'ADMIN') {
      return NextResponse.json({ error: 'Unauthorized. Only Admins can trigger reconciliation sync.' }, { status: 401 });
    }

    // Start timer for manual sync
    const start = performance.now();

    // The actual reconciliation job 
    const provider = new RazorpayProvider();
    const repo = new PaymentRepository();
    const paymentService = new PaymentService(provider, repo);
    const result = await paymentService.reconcilePendingPayments();

    const durationMs = Math.round(performance.now() - start);

    // Audit Log for manual trigger
    await prisma.auditLog.create({
      data: {
        action: 'MANUAL_RECONCILIATION',
        tableName: 'Payment',
        recordId: 'global',
        newValue: { ...result, durationMs },
        createdAt: new Date()
      }
    });

    return NextResponse.json({
      success: true,
      message: 'Reconciliation Complete',
      data: {
        ...result,
        durationMs
      }
    }, { status: 200 });

  } catch (error) {
    console.error('Reconciliation Sync API Error:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
