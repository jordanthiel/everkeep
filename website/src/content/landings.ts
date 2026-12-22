import {
  experimentEligibility,
  initialHeadline,
  type Page,
  type Patch,
  type Section,
  sections,
} from '../../../supabase/functions/_shared/sharing/growth/model'
export type Faq = [string, string]
export type Landing = {
  page: Page
  title: string
  description: string
  socialTitle: string
  socialImage: string
  angle: string
  benefit: string
  benefits: [string, string][]
  primaryTarget: '/app/'
  secondaryTarget: 'demo' | 'steps' | 'privacy' | 'pricing'
  faqs: Faq[]
  eligible: boolean
  headline: string
  support: string
  primary: string
  secondary: string
  image: NonNullable<Patch['image']>
  heroPricing: boolean
  heroCta: NonNullable<Patch['heroCta']>
  sections: Section[]
  demo: NonNullable<Patch['demo']>
}
const questions: Faq[] = [
  [
    'Do I need a card to start?',
    'No. Verify your email, create your vault and start with five entries and five attachments. At a free limit you can still read and export what you already saved.',
  ],
  [
    'Can someone open my vault in an emergency?',
    'Invite the people you choose in advance. Select their records and permissions, then send the private invitation link yourself. They sign in with the invited email to accept. They can open their shared records while you are offline.',
  ],
  [
    'What if I lose my recovery key?',
    'A trusted device can export another copy. A new device needs both email verification and your recovery key or recovery file. If you lose them and every trusted device, Everkeep cannot recover an end-to-end encrypted vault.',
  ],
  [
    'What happens if Everkeep closes?',
    'Web vaults and online sharing need the service. New desktop vaults and backups also require the online account service to open or restore. Older password-only desktop vaults use their original password. While you have access, download your web ZIP or save a readable family packet. These unencrypted copies open offline. Store them securely.',
  ],
  [
    'Can I take my records and attachments with me?',
    'A web vault owner can export a readable ZIP with their records and attached files. It is a personal export and cannot be restored as a desktop vault. An HTML family packet opens offline without an Everkeep account. Deliver any attachments separately.',
  ],
  [
    'Does Everkeep replace a will or trust?',
    'Everkeep organizes the details around your plan. It does not create a will, trust, beneficiary designation or other legal document. Keep signed originals and follow your adviser’s guidance.',
  ],
  [
    'How does the refund work?',
    'Email support@useeverkeep.com within 30 days of purchase to request a full refund to the original payment method. Include the checkout email or receipt so we can locate the order.',
  ],
]
const base: Landing = {
  page: '/',
  angle: 'A digital family emergency binder',
  headline: initialHeadline,
  support:
    'Organize your important documents, accounts, contacts and instructions in one secure place — so your loved ones are never left searching for answers.',
  primary: 'Create my free vault',
  secondary: 'See how it works',
  image: 'vault',
  heroPricing: false,
  heroCta: 'before-image',
  demo: 'tour',
  sections: [...sections],
  title: 'Everkeep | A digital family emergency binder',
  socialTitle: 'Would your family know what to do?',
  description:
    'Create a private family emergency binder for documents, accounts, contacts and instructions. Start free and upgrade for $79 once.',
  socialImage: '/og-image.png',
  benefit: 'Give the people you trust a clear place to start.',
  faqs: questions,
  eligible: true,
  primaryTarget: '/app/',
  secondaryTarget: 'demo',
  benefits: [
    ['Find an original', 'Record where a signed document lives or attach a copy to its record.'],
    [
      'Keep the lights on',
      'Gather account details, service contacts and the instructions behind recurring bills.',
    ],
    [
      'Leave a personal handoff',
      'Write wishes or a letter. Share selected records online or prepare a readable family packet.',
    ],
  ],
}
type Angle =
  & Pick<Landing, 'angle' | 'headline' | 'support' | 'title' | 'benefit'>
  & Partial<Omit<Landing, 'page' | 'eligible'>>
  & { question: Faq }
const angles: Record<Exclude<Page, '/'>, Angle> = {
  '/family': {
    angle: 'For your family',
    headline: 'Give your family a place to turn when they need you.',
    support: 'Keep the contacts, documents and small instructions your family usually asks you for together.',
    title: 'Family preparedness | Everkeep',
    benefit: 'Make the handoff easier for the people closest to you.',
    question: [
      'Can I share just a few things?',
      'Yes. Choose which records to share and whether each invited person can edit.',
    ],
  },
  '/estate-planning': {
    angle: 'Alongside your estate plan',
    headline: 'Your will says what happens. Help your family find what they need.',
    support:
      'Keep your adviser’s details, the location of signed originals and the instructions around them in a private vault.',
    title: 'A practical estate planning companion | Everkeep',
    benefit: 'Connect legal documents with the practical steps that follow.',
    benefits: [['Locate signed originals', 'Record where your will and trust documents are kept.'], [
      'Find the right adviser',
      'Keep contact details for the people familiar with your plan.',
    ], ['Prepare the handoff', 'Select the information each trusted person should receive.']],
    question: questions[5],
  },
  '/legacy': {
    angle: 'For the people you love',
    headline: 'Leave the words only you could write.',
    support:
      'Keep personal letters and wishes alongside the practical details your loved ones may one day need.',
    title: 'Letters and family legacy | Everkeep',
    benefit: 'Give the next generation something in your own words.',
    question: [
      'Can I leave a letter for one person?',
      'Save the letter in your vault and select the records you want to share with that recipient.',
    ],
  },
  '/household': {
    angle: 'Everyday household details',
    headline: 'If someone took over tomorrow, could they run your household?',
    support:
      'Bring bill instructions, service contacts and household documents together so the next person knows where to begin.',
    title: 'A household organizer for families | Everkeep',
    benefit: 'Pass on the details that keep a home running.',
    question: [
      'Where should I begin?',
      'Try the contact for a repair, the location of a shutoff or instructions for a bill you usually handle.',
    ],
  },
  '/emergency-binder': {
    angle: 'Your digital emergency binder',
    headline: 'An emergency binder your family can actually open.',
    support:
      'Collect important documents and clear instructions, then decide what each trusted person can see.',
    title: 'Build a digital emergency binder | Everkeep',
    benefit: 'Keep emergency information close, even when you are away.',
    question: questions[1],
  },
}
export function landingFor(page: Page, patch: Patch = {}): Landing {
  const a = page === '/' ? null : angles[page]
  return {
    ...base,
    ...(a &&
      {
        ...a,
        socialTitle: a.socialTitle ?? a.headline,
        description: a.description ?? a.support,
        faqs: a.faqs ?? [a.question, ...questions.filter((q) => q[0] !== a.question[0])],
      }),
    page,
    eligible: experimentEligibility[page],
    ...patch,
  }
}
