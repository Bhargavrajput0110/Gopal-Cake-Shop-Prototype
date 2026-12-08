import { NextResponse } from 'next/server';
import { withApiHandler } from '@/lib/withApiHandler';
import { CustomerService } from '@/services/CustomerService';
import { CreateCustomerSchema } from '@/dtos/CustomerSchemas';

const ALLOWED_CUSTOMER_ROLES = ['ADMIN', 'MANAGER', 'SALESPERSON'];

export const GET = withApiHandler(async (ctx) => {
  if (!ctx.appRole || !ALLOWED_CUSTOMER_ROLES.includes(ctx.appRole)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const customers = await CustomerService.listCustomers();
  return NextResponse.json(customers);
});

export const POST = withApiHandler(async (ctx) => {
  if (!ctx.appRole || !ALLOWED_CUSTOMER_ROLES.includes(ctx.appRole)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const body = await ctx.req.json();
  const data = CreateCustomerSchema.parse(body);

  const customer = await CustomerService.createCustomer(data);
  return NextResponse.json(customer, { status: 201 });
});
