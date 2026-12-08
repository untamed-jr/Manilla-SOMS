/** Plain-English names for the action codes the server records. A code not listed here is shown as it is. */
const ACTION_LABELS: Record<string, string> = {
  'auth.login': 'Signed in',
  'auth.logout': 'Signed out',
  'auth.sign_in_paused': 'Sign-in paused after wrong passwords',
  'document.create': 'Added a document',
  'document.update': 'Changed a document',
  'document.file_directly': 'Filed a document directly, with no payment',
  'document.hold_on': 'Marked a bill DO NOT PAY',
  'document.hold_off': 'Cleared a DO NOT PAY hold',
  'document.permanent_on': 'Marked a document Permanent',
  'document.permanent_off': 'Removed the Permanent tag',
  'bundle.create': 'Bundled invoices with a receipt',
  'bundle.add_receipt': 'Added a receipt to a bundle',
  'bundle.replace_receipt': 'Replaced a receipt in a bundle',
  'bundle.unfile': 'Unfiled a bundle',
  'bundle.move': 'Moved a bundle to another year',
  'vendor.create': 'Added a vendor',
  'folder.create': 'Created a folder',
  'folder.rename': 'Renamed a folder',
  'folder.adopt': 'Linked a folder to a vendor',
  'folder.archive': 'Archived a folder',
  'folder.restore': 'Brought a folder back from the archive',
  'folder.delete': 'Deleted a folder',
  'trash.move': 'Moved a document to the Trash',
  'trash.restore': 'Restored a document from the Trash',
  'trash.delete': 'Permanently deleted a document',
  'trash.empty': 'Emptied the Trash',
  'user.create': 'Added a user',
  'user.update': 'Changed a user',
  'user.reset_sign_in': 'Reset sign-in attempts',
  'setting.update': 'Changed a setting',
};

export function actionLabel(code: string): string {
  return ACTION_LABELS[code] ?? code;
}
