import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { ReconciliationService } from '@/services/payment/ReconciliationService';

export async function GET() {
  try {
    const session = await auth();
    const role = (session?.user as any)?.role?.toUpperCase();
    if (!session?.user || !['ADMIN', 'MANAGER'].includes(role)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const report = await ReconciliationService.getHealthReport();

    // If manager, we might filter report to only show their branch issues (can be implemented later)

    return NextResponse.json(report, { status: 200 });
  } catch (error) {
    console.error('Reconciliation Health API Error:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
