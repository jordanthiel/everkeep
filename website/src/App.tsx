import { LandingPage } from './growth/LandingPage'
import { landingFor } from './content/landings'
import { type Experience, marketingPage } from '../../supabase/functions/_shared/sharing/growth/model'
import { checkout } from './config/checkout'
import { BuySuccess } from './components/BuySuccess'
export default function App(
  { path = '/', exp = { patch: {}, exposures: [] } }: { path?: string; exp?: Experience },
) {
  return path.replace(/\/$/, '') === '/buy/success'
    ? <BuySuccess />
    : <LandingPage p={landingFor(marketingPage(path) ?? '/', exp.patch)} checkoutUrl={checkout.paymentLink} />
}
