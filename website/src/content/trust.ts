// Publish only consented quotes and photos. Empty content renders no section.
export interface Testimonial {
  quote: string
  name: string
  context: string
  photo: string
}
export const testimonials: Testimonial[] = []

// Confirm commercial storage terms before enabling this FAQ.
export const hostedStorageAnswer: string | null = null

export const pricingFaqs = [
  {
    question: 'What happens if Everkeep shuts down?',
    answer: 'Web vaults need the service to open. Download a personal ZIP with your records and files while you have access. Desktop files stay on your computer. New desktop vaults and their backups require the verified owner and Everkeep’s online key service. If that service closes, you cannot unlock those files, restore those backups or use shared access. Older password-only vaults still use their original password in the desktop app. While you have access, save an unencrypted HTML packet for your family. It opens offline in a browser without Everkeep. Store it securely and provide any attachments separately.'
  },
  {
    question: 'Does my family need Everkeep to read a packet?',
    answer: 'No. Your executor or heirs can open a saved HTML packet in any browser — no app, no account, nothing to install. In the desktop app, choose the records, add a personal introduction, preview, and save the packet, then give the file to your recipient. It is an unencrypted copy and does not include attached files; store and share it carefully. Online shared vaults are separate and require email sign-in.'
  },
  ...(hostedStorageAnswer ? [{ question: 'Is hosted storage included in Lifetime?', answer: hostedStorageAnswer }] : [])
]

// Supply an actual app screenshot with realistic fictional data; never invent a user vault.
export const productPreview: { src: string; alt: string; caption: string } | null = null
