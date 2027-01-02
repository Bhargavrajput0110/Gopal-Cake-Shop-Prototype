/**
 * NotificationMatrix — V4 Architecture
 *
 * Maps Timeline action strings (from OrderStateMachine) to notification rules.
 * WhatsApp rules now use NotificationType strings that WhatsAppTemplateService resolves.
 * Delivery-type discrimination happens inside WhatsAppTemplateService, not here.
 */

export interface NotificationRule {
  /** Who receives the notification */
  recipientRole: 'CUSTOMER' | 'CHEF' | 'DELIVERY' | 'SALES' | 'ORDER_CREATOR' | 'MANAGER' | 'DRIVER_ASSIGNEE' | 'BRANCH_STAFF';
  channel: 'WHATSAPP' | 'SMS' | 'PUSH' | 'IN_APP';
  /**
   * For WHATSAPP channel: a NotificationType key consumed by WhatsAppTemplateService.
   * For IN_APP/PUSH channels: a human-readable label for the notification title.
   */
  templateName: string;
}

/**
 * Maps Timeline `action` strings (from OrderStateMachine.TransitionAction)
 * to arrays of NotificationRule.
 *
 * IMPORTANT: Do NOT add delivery-type logic here.
 * WhatsApp template selection by delivery type is handled in WhatsAppTemplateService.
 */
export const NotificationMatrix: Record<string, NotificationRule[]> = {
  // Customer submitted a custom cake quote from website — alert Sales to review & price it
  'QUOTE_CREATED': [
    { recipientRole: 'SALES', channel: 'IN_APP', templateName: '🎂 New Custom Cake Quote Request' },
    { recipientRole: 'MANAGER', channel: 'IN_APP', templateName: '🎂 New Custom Cake Quote Request' },
  ],

  // Sales sends the priced quote to the customer via WhatsApp
  'send-quote': [
    { recipientRole: 'CUSTOMER', channel: 'WHATSAPP', templateName: 'QUOTE_CREATED' },
  ],

  // Online payment verified (Razorpay SDK or Payment Link) → send customer confirmation immediately
  'PAYMENT_CAPTURED': [
    { recipientRole: 'CUSTOMER', channel: 'WHATSAPP', templateName: 'ORDER_APPROVED' },
  ],
  'PAYMENT_RECEIVED': [
    { recipientRole: 'CUSTOMER', channel: 'WHATSAPP', templateName: 'ORDER_APPROVED' },
  ],
  'QUOTE_CONVERTED': [
    { recipientRole: 'CUSTOMER', channel: 'WHATSAPP', templateName: 'ORDER_APPROVED' },
  ],

  // Sales approves the order → customer receives approval message
  'approve': [
    { recipientRole: 'CUSTOMER', channel: 'WHATSAPP', templateName: 'ORDER_APPROVED' },
    { recipientRole: 'CHEF', channel: 'IN_APP', templateName: 'Order Approved — Awaiting Chef' },
  ],

  // POS creates the order instantly (bypasses approve step)
  // Notify ONLY the salesperson who created the order (not other salespersons), plus Kitchen Chef
  'CREATED_VIA_STOREFRONT': [
    { recipientRole: 'CUSTOMER', channel: 'WHATSAPP', templateName: 'ORDER_APPROVED' },
    { recipientRole: 'CHEF', channel: 'IN_APP', templateName: 'New POS Order — Awaiting Chef' },
    { recipientRole: 'ORDER_CREATOR', channel: 'IN_APP', templateName: 'POS Order Created Successfully' },
  ],

  // Chef accepts the order
  'chef-accept': [
    { recipientRole: 'BRANCH_STAFF', channel: 'IN_APP', templateName: 'Chef Accepted Order' },
  ],

  // Chef starts making
  'start-making': [
    { recipientRole: 'BRANCH_STAFF', channel: 'IN_APP', templateName: 'Order In Production' },
  ],

  // Chef marks order as ready (READY_FOR_PICKUP)
  // WhatsApp message goes to CUSTOMER; delivery type discriminated in WhatsAppTemplateService
  'ready': [
    { recipientRole: 'CUSTOMER', channel: 'WHATSAPP', templateName: 'ORDER_READY' },
    { recipientRole: 'DELIVERY', channel: 'IN_APP', templateName: 'Order Ready — Assign Driver' },
    { recipientRole: 'SALES', channel: 'IN_APP', templateName: 'Order Ready for Dispatch' },
  ],

  // Driver assigned
  'assign-driver': [
    { recipientRole: 'DRIVER_ASSIGNEE', channel: 'IN_APP', templateName: 'Delivery Assigned to You' },
  ],

  // Driver marks order as on the way (DELIVERY only)
  'on-the-way': [
    { recipientRole: 'CUSTOMER', channel: 'WHATSAPP', templateName: 'OUT_FOR_DELIVERY' },
  ],

  // Driver marks delivered (DELIVERY only)
  'deliver': [
    { recipientRole: 'CUSTOMER', channel: 'WHATSAPP', templateName: 'ORDER_DELIVERED' },
    { recipientRole: 'MANAGER', channel: 'IN_APP', templateName: 'Order Delivered' },
  ],

  // Salesperson marks pickup complete (PICKUP only)
  'complete': [
    { recipientRole: 'CUSTOMER', channel: 'WHATSAPP', templateName: 'ORDER_PICKED_UP' },
    { recipientRole: 'MANAGER', channel: 'IN_APP', templateName: 'Order Picked Up' },
  ],

  // Admin/Sales cancels the order
  'cancel': [
    { recipientRole: 'CUSTOMER', channel: 'WHATSAPP', templateName: 'ORDER_CANCELLED' },
    { recipientRole: 'CHEF', channel: 'IN_APP', templateName: 'Order Cancelled' },
    { recipientRole: 'BRANCH_STAFF', channel: 'IN_APP', templateName: 'Order Cancelled' },
  ],

  // Failure recovery
  'fail-delivery': [
    { recipientRole: 'SALES', channel: 'IN_APP', templateName: 'Delivery Failed' },
    { recipientRole: 'MANAGER', channel: 'IN_APP', templateName: 'Delivery Failed' },
  ],
  'MARK_FAILED': [
    { recipientRole: 'SALES', channel: 'IN_APP', templateName: 'Delivery Failed' },
    { recipientRole: 'MANAGER', channel: 'IN_APP', templateName: 'Delivery Failed' },
  ],

  // Vendor tasks (in-app only)
  'VENDOR_ACCEPTED': [
    { recipientRole: 'SALES', channel: 'IN_APP', templateName: 'Vendor Accepted' },
  ],
  'VENDOR_READY': [
    { recipientRole: 'SALES', channel: 'IN_APP', templateName: 'Vendor Component Ready' },
  ],

  // Admin override (driver assignment via admin)
  'ADMIN_OVERRIDE': [
    { recipientRole: 'DRIVER_ASSIGNEE', channel: 'IN_APP', templateName: 'Delivery Assigned to You' },
  ],
};
