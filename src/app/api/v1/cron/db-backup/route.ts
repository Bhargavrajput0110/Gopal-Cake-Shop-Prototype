import { NextResponse } from 'next/server'
import { gzipSync } from 'node:zlib'
import { prisma } from '@/lib/prisma'
import { supabaseAdmin } from '@/lib/supabase'

const BACKUP_BUCKET = 'db-backups'
const MAX_BACKUPS_TO_RETAIN = 30

function isAuthorized(req: Request): boolean {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) return process.env.NODE_ENV !== 'production'

  const authHeader = req.headers.get('authorization')
  const xCronSecret = req.headers.get('x-cron-secret')
  return authHeader === `Bearer ${cronSecret}` || xCronSecret === cronSecret
}

async function ensurePrivateBucketExists() {
  const { data: buckets, error } = await supabaseAdmin.storage.listBuckets()
  if (error) throw new Error(`Failed to list storage buckets: ${error.message}`)
  const exists = buckets?.some((b) => b.name === BACKUP_BUCKET)
  if (!exists) {
    const { error: createErr } = await supabaseAdmin.storage.createBucket(BACKUP_BUCKET, {
      public: false,
      fileSizeLimit: 52_428_800, // 50 MB
    })
    if (createErr && !createErr.message.toLowerCase().includes('already exists')) {
      throw new Error(`Failed to create backup bucket: ${createErr.message}`)
    }
  }
}

async function handleBackup(req: Request) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const [
      branches,
      categories,
      products,
      designs,
      coupons,
      settings,
      customers,
      orders,
      orderItems,
      payments,
      ledgerEntries,
      vendorTasks,
      branchTransfers,
      retailers,
      retailerLedgerEntries,
      rawIngredients,
      inventoryBatches,
      inventoryUnits,
      prepStocks,
      brownieTrays,
      users,
    ] = await Promise.all([
      prisma.branch.findMany(),
      prisma.category.findMany(),
      prisma.product.findMany(),
      prisma.design.findMany(),
      prisma.coupon.findMany(),
      prisma.settings.findMany(),
      prisma.customer.findMany(),
      prisma.order.findMany(),
      prisma.orderItem.findMany(),
      prisma.payment.findMany(),
      prisma.ledgerEntry.findMany(),
      prisma.vendorTask.findMany(),
      prisma.branchTransfer.findMany(),
      prisma.retailer.findMany(),
      prisma.retailerLedgerEntry.findMany(),
      prisma.rawIngredient.findMany(),
      prisma.inventoryBatch.findMany(),
      prisma.inventoryUnit.findMany(),
      prisma.prepStock.findMany(),
      prisma.brownieTray.findMany(),
      prisma.user.findMany({
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          branchId: true,
          status: true,
          deliveryScope: true,
          customPermissions: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
    ])

    const snapshot = {
      version: 1,
      exportedAt: new Date().toISOString(),
      tables: {
        branches,
        categories,
        products,
        designs,
        coupons,
        settings,
        customers,
        orders,
        orderItems,
        payments,
        ledgerEntries,
        vendorTasks,
        branchTransfers,
        retailers,
        retailerLedgerEntries,
        rawIngredients,
        inventoryBatches,
        inventoryUnits,
        prepStocks,
        brownieTrays,
        users,
      },
    }

    const jsonStr = JSON.stringify(snapshot)
    const compressed = gzipSync(Buffer.from(jsonStr, 'utf8'))

    await ensurePrivateBucketExists()
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const filePath = `db-snapshot-${stamp}.json.gz`

    const { error: uploadErr } = await supabaseAdmin.storage
      .from(BACKUP_BUCKET)
      .upload(filePath, compressed, {
        contentType: 'application/gzip',
        upsert: false,
      })

    if (uploadErr) {
      throw new Error(`Upload failed: ${uploadErr.message}`)
    }

    // Rotate old snapshots beyond retention window
    const { data: existingFiles } = await supabaseAdmin.storage.from(BACKUP_BUCKET).list('', {
      limit: 100,
      sortBy: { column: 'created_at', order: 'asc' },
    })
    if (existingFiles && existingFiles.length > MAX_BACKUPS_TO_RETAIN) {
      const toDelete = existingFiles
        .slice(0, existingFiles.length - MAX_BACKUPS_TO_RETAIN)
        .map((f) => f.name)
      if (toDelete.length > 0) {
        await supabaseAdmin.storage.from(BACKUP_BUCKET).remove(toDelete)
      }
    }

    return NextResponse.json({
      success: true,
      bucket: BACKUP_BUCKET,
      file: filePath,
      compressedBytes: compressed.byteLength,
      counts: {
        orders: orders.length,
        orderItems: orderItems.length,
        customers: customers.length,
        products: products.length,
        payments: payments.length,
        ledgerEntries: ledgerEntries.length,
      },
      timestamp: snapshot.exportedAt,
    })
  } catch (err: any) {
    console.error('[Cron/DBBackup] Snapshot failed:', err)
    return NextResponse.json({ success: false, error: err?.message || 'Backup failed' }, { status: 500 })
  }
}

export async function GET(req: Request) {
  return handleBackup(req)
}

export async function POST(req: Request) {
  return handleBackup(req)
}

