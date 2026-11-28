/**
 * The legal pages: Terms of Service, Privacy Policy, Returns & Refunds and
 * the Copyright & Content policy. Words only. Rates, discounts and return
 * allowances are deliberately not quoted here: they are settings, shown in
 * the portals, and these pages point at them.
 *
 * Change EFFECTIVE whenever the meaning of a page changes.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useSeo } from '../lib/seo';

const EFFECTIVE = 'November 28, 2026';
const CONTACT = 'support@comicbistro.com';

const mail = <a href={`mailto:${CONTACT}`}>{CONTACT}</a>;

const PAGES = [
  { to: '/terms', label: 'Terms of Service' },
  { to: '/privacy', label: 'Privacy Policy' },
  { to: '/returns', label: 'Returns & Refunds' },
  { to: '/copyright', label: 'Copyright & Content' },
];

function LegalPage({ title, intro, children }: { title: string; intro: ReactNode; children: ReactNode }) {
  return (
    <div className="pod">
      <div className="container legal" style={{ padding: '2.5rem 1.25rem 4rem', maxWidth: 820 }}>
        <div className="eyebrow">Comic Bistro</div>
        <h1 className="display-lg" style={{ margin: '.3rem 0 .4rem' }}>{title}</h1>
        <img className="flourish left" src="/brand/book-flourish.png" alt="" />
        <p className="dim" style={{ marginTop: 0 }}>Effective {EFFECTIVE}</p>
        <p className="lead">{intro}</p>
        {children}
        <hr style={{ margin: '2.5rem 0 1rem', border: 0, borderTop: '1px solid var(--border)' }} />
        <p className="dim" style={{ fontSize: '.9rem' }}>
          {PAGES.map((p, i) => (
            <span key={p.to}>{i > 0 && ' · '}<Link to={p.to}>{p.label}</Link></span>
          ))}
          {' · '}Questions: {mail}
        </p>
      </div>
    </div>
  );
}

function S({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section style={{ marginTop: '2rem' }}>
      <h2 style={{ fontSize: '1.25rem', margin: '0 0 .5rem' }}>{n}. {title}</h2>
      {children}
    </section>
  );
}

/* -------------------------------------------------------------------- Terms */

export function Terms() {
  useSeo({ title: 'Terms of Service', description: 'The terms that apply to publishers, comic shops and visitors using Comic Bistro.' });
  return (
    <LegalPage
      title="Terms of Service"
      intro={<>These terms are the agreement between you and Comic Bistro (“Comic Bistro,” “we,” “us”) when you use comicbistro.com, the publisher portal or the wholesale portal. By creating an account, applying, listing a title or placing an order, you agree to them.</>}
    >
      <S n={1} title="What Comic Bistro is">
        <p>Comic Bistro is a distributor for independent comics. Publishers list titles, comic shops order them at wholesale from a quarterly catalog, and we print and ship each order or the publisher ships it from a purchase order. The wholesale portal is a business-to-business service: it is for retailers buying for resale, not for the general public.</p>
        <p>We also run a merch shop on the site, which is open to everyone. Shop orders are paid by card at checkout and ship within the United States. Prices, shipping and any sales tax are shown before you pay. An order is accepted when payment succeeds; if we cannot fill it we will refund it. Returns of shop items are covered in <Link to="/returns">Returns &amp; Refunds</Link>.</p>
      </S>

      <S n={2} title="Accounts">
        <ul>
          <li>You must be at least 18 and able to enter a contract on behalf of the publisher or shop you represent.</li>
          <li>Publisher and shop accounts are opened by application. We may approve, decline, suspend or close an account at our discretion, including when information is false or an account is used to defraud or harm someone.</li>
          <li>Keep your sign-in details and any integration keys secret. You are responsible for what is done through your account. Tell us at {mail} if you think someone else has access.</li>
          <li>Keep your contact, shipping, tax and payout details accurate. We rely on them to ship, bill and pay.</li>
        </ul>
      </S>

      <S n={3} title="Terms for publishers">
        <ul>
          <li><strong>A juried catalog.</strong> Applying does not guarantee acceptance. We review every application and every listing, and accept titles at our sole discretion based on the amount of finished work, production quality and fit for the comic shops we serve. We may decline a publisher or a title, or remove a listing, and are not required to give a reason.</li>
          <li><strong>Minimum cover price.</strong> Every title listed with us must carry a cover price at or above the catalog minimum shown on the Apply page and in the listing form. We may change the minimum for future listings.</li>
          <li><strong>Listing fee.</strong> Applying is free. When we accept a series, you pay a one-time listing fee for that series, in the amount shown on the Apply page and on the bill in your publisher portal. It covers every issue and cover of the series. Approved issues are placed in a catalog once the fee is paid. The fee is not refundable once the series has been listed in a catalog; if we cancel a paid series before it is ever listed, we refund the fee.</li>
          <li><strong>Your rights and your files.</strong> You keep every right in your work. By listing a title you confirm that you own or control the rights needed to publish, print and distribute it, including the art, text, logos and any likenesses, and that it does not infringe anyone else’s rights or break the law.</li>
          <li><strong>The license you give us.</strong> You grant Comic Bistro a non-exclusive license to reproduce, print, store, display, promote and distribute the listed title and its cover and preview images, for as long as it is listed and for as long afterward as it takes to fulfill orders already placed. The license is not exclusive: you remain free to sell the same title anywhere else.</li>
          <li><strong>Listings are reviewed.</strong> Every listing is reviewed before it appears in a catalog. We may decline or remove a listing, including for file problems, rights concerns, or content that falls outside our <Link to="/copyright">Copyright &amp; Content policy</Link>.</li>
          <li><strong>Pricing.</strong> You set the cover price. Shops buy at the wholesale discount for their tier. The commission we keep, and the printing charge for titles we print, are shown in your portal and on the listing before you submit it.</li>
          <li><strong>Catalog cycles.</strong> An approved listing goes into a quarterly catalog. When the catalog reaches its final order cutoff, the shops’ orders are locked. For titles we print, we print the quantity ordered. For titles you ship, you receive a purchase order and agree to ship it complete, on time, with tracking.</li>
          <li><strong>Payouts.</strong> Wholesale sales are credited to your statement for the cycle, less commission, printing charges, and any returns or adjustments charged to you. Statements are paid by the method on your profile. You are responsible for your own taxes and for giving us the tax information we ask for.</li>
          <li><strong>Damage claims.</strong> Misprints and transit damage on books we printed or shipped are our cost. Damage to titles you shipped yourself may be charged against your statement. Unsold copies are not returned to you or charged to you. See <Link to="/returns">Returns &amp; Refunds</Link>.</li>
          <li><strong>Withdrawing a title.</strong> You may withdraw a listing at any time. Orders already locked at a final order cutoff will still be printed, shipped and paid out.</li>
        </ul>
      </S>

      <S n={4} title="Terms for comic shops">
        <ul>
          <li><strong>Wholesale accounts.</strong> There is no fee to open or keep a wholesale account. Accounts are for brick-and-mortar comic and book shops with a physical storefront open to the public; online-only, convention-only and home-based sellers are not eligible. We verify each application and may close an account that no longer operates a store. Wholesale pricing is for retailers buying for resale. We may ask for a resale certificate or other proof that you are a retailer, and may charge sales tax where we are required to and no valid certificate is on file.</li>
          <li><strong>Ordering.</strong> Orders are placed against a catalog and can be changed until its final order cutoff. At the cutoff your order is final, because books are printed to the count you ordered.</li>
          <li><strong>Prices and discounts.</strong> You pay cover price less the wholesale discount for your tier. The tiers and your current discount are shown in the wholesale portal. We may change tiers for future catalogs; a change never applies to an order already locked.</li>
          <li><strong>Shipping and invoices.</strong> Shipping is billed at cost when the order ships unless a flat rate is shown. Payment is due on the invoice. Unpaid invoices may lead us to hold future orders or close the account.</li>
          <li><strong>Payment.</strong> Invoices are paid by card through our payment processor’s secure checkout, or another method we agree with you. We do not see or store your full card number.</li>
          <li><strong>No returns of unsold books; damage claims.</strong> Books are printed to your order and unsold copies cannot be returned. Copies that arrive damaged, misprinted, wrong or missing are handled under <Link to="/returns">Returns &amp; Refunds</Link>, and approved claims become store credit unless that page says otherwise.</li>
          <li><strong>Street dates and resale.</strong> Where a catalog gives an in-store date, do not sell a title before it. Sell only to end customers; wholesale accounts may not be used to supply other distributors.</li>
          <li><strong>Point-of-sale connections.</strong> If you connect a point-of-sale system or use an integration key, you authorize us to exchange order, invoice, shipment and catalog data with that system on your behalf. You can disconnect it at any time.</li>
        </ul>
      </S>

      <S n={5} title="Acceptable use">
        <p>Do not misuse the service. That includes: breaking the law; infringing someone’s rights; submitting false information; attempting to access another account or our systems without permission; scraping or overloading the site; uploading malware; or using the service to harass, defraud or harm anyone.</p>
      </S>

      <S n={6} title="Our content and yours">
        <p>The Comic Bistro name, logo, mascot, site design and software belong to us. Titles, covers and other material supplied by publishers belong to them and appear here under the license above. Do not copy catalog content except as needed to sell the titles you order.</p>
      </S>

      <S n={7} title="Third-party services">
        <p>We rely on other companies to process payments, send email, store files and carry packages. Their own terms apply to their part of the work. We are not responsible for a carrier’s delay or a third-party system being unavailable, though we will help sort it out.</p>
      </S>

      <S n={8} title="Disclaimers">
        <p>We work hard to keep the service accurate and available, but it is provided “as is.” To the fullest extent the law allows, we disclaim all warranties not stated in these terms, including implied warranties of merchantability, fitness for a particular purpose and non-infringement. We do not promise that any title will sell, that printing will match a screen exactly, or that the site will be uninterrupted or error-free.</p>
      </S>

      <S n={9} title="Limit of liability">
        <p>To the fullest extent the law allows, Comic Bistro is not liable for indirect, incidental, special, consequential or punitive damages, or for lost profits, sales or data. Our total liability for any claim relating to the service is limited to the greater of (a) the amounts you paid to us, or we paid to you, for the order or listing the claim is about, or (b) one hundred U.S. dollars. Nothing here limits liability that cannot be limited by law.</p>
      </S>

      <S n={10} title="Indemnity">
        <p>You agree to defend and indemnify Comic Bistro against claims, losses and costs (including reasonable attorneys’ fees) arising from material you submit, your breach of these terms, or your violation of the law or of someone else’s rights. For publishers, that includes any claim that a title you listed infringes a third party’s rights.</p>
      </S>

      <S n={11} title="Ending the relationship">
        <p>You may close your account at any time by writing to {mail}. We may suspend or close an account that breaks these terms. Closing an account does not cancel orders already locked, invoices already due, or payouts already earned, and the sections that by their nature should survive (rights, payment, disclaimers, liability, indemnity, governing law) continue to apply.</p>
      </S>

      <S n={12} title="Changes to these terms">
        <p>We may update these terms. When a change is material we will post the new version here with a new effective date and tell account holders by email. Using the service after the effective date means you accept the change. A change does not apply to an order that was already locked.</p>
      </S>

      <S n={13} title="Governing law and disputes">
        <p>These terms are governed by the laws of the State of Indiana, without regard to its conflict-of-law rules. Any dispute that we cannot resolve by talking it through will be brought in the state or federal courts serving Porter County, Indiana, and you and we consent to those courts. Please write to us first; most problems are solved with one email.</p>
      </S>

      <S n={14} title="General">
        <p>These terms, with the <Link to="/privacy">Privacy Policy</Link>, <Link to="/returns">Returns &amp; Refunds</Link> and <Link to="/copyright">Copyright &amp; Content</Link> pages, are the whole agreement between us about the service. If part of them is found unenforceable, the rest still applies. Our not enforcing a term is not a waiver of it. You may not transfer your account without our consent. We are independent businesses: nothing here makes either of us the other’s partner, agent or employee.</p>
      </S>

      <S n={15} title="Contact">
        <p>Comic Bistro, Portage, Indiana. Write to {mail} or use the <Link to="/contact">contact form</Link>.</p>
      </S>
    </LegalPage>
  );
}

/* ------------------------------------------------------------------ Privacy */

export function Privacy() {
  useSeo({ title: 'Privacy Policy', description: 'What information Comic Bistro collects, how it is used, who it is shared with, and the choices you have.' });
  return (
    <LegalPage
      title="Privacy Policy"
      intro={<>This policy explains what information Comic Bistro collects when you use comicbistro.com and our portals, what we do with it, and the choices you have. The short version: we collect what we need to run a distribution business, we do not sell it, and we do not run advertising trackers.</>}
    >
      <S n={1} title="Information we collect">
        <p><strong>Information you give us</strong></p>
        <ul>
          <li><strong>Account details:</strong> name, email address, phone number and a password (stored only as a one-way hash).</li>
          <li><strong>Shop details:</strong> business name, contact person, address, website, resale certificate and tax-exemption details, tax ID if you provide one, and the point-of-sale system you use.</li>
          <li><strong>Publisher details:</strong> business name, contact person, website, and how you want to be paid, including the payout details you enter.</li>
          <li><strong>Orders:</strong> what was ordered, shipping and billing addresses, invoices, returns and store credit.</li>
          <li><strong>Files:</strong> the print files, covers, previews and other documents you upload.</li>
          <li><strong>Messages:</strong> what you send through the contact form or by email, and your newsletter sign-up if you make one.</li>
        </ul>
        <p><strong>Information collected automatically</strong></p>
        <ul>
          <li><strong>Sign-in records:</strong> the time and IP address of your last sign-in, and security events such as failed sign-in attempts.</li>
          <li><strong>Server logs:</strong> IP address, browser type and the pages requested, kept for security and troubleshooting.</li>
          <li><strong>Email delivery:</strong> whether a message we sent was delivered, bounced, opened or clicked, as reported by our email provider.</li>
        </ul>
        <p><strong>Payment information.</strong> Card payments are taken inside a secure checkout run by our payment processor. Your card number goes to the processor, not to us. We receive a payment reference, the amount and whether it succeeded.</p>
      </S>

      <S n={2} title="How we use it">
        <ul>
          <li>To run your account and review applications.</li>
          <li>To build catalogs, take and fulfill orders, print, ship, invoice and pay out.</li>
          <li>To send transactional email: receipts, invoices, shipping notices, statements, sign-in links.</li>
          <li>To send catalog announcements and newsletters where you have asked for them or have an account with us. Every such email has an unsubscribe link.</li>
          <li>To keep the service secure, prevent fraud and fix problems.</li>
          <li>To meet legal, tax and accounting obligations.</li>
        </ul>
      </S>

      <S n={3} title="Who we share it with">
        <p>We do not sell personal information, and we do not share it for advertising. We share it only as follows:</p>
        <ul>
          <li><strong>Between publishers and shops, as the work requires.</strong> A publisher that ships its own titles receives the shop name and ship-to address on the purchase order. Shops see the publisher’s name and public profile. Publishers see sales figures for their own titles.</li>
          <li><strong>Service providers</strong> that work for us under contract: our payment processor, email delivery provider, cloud file storage and hosting providers, and shipping carriers.</li>
          <li><strong>Systems you connect.</strong> If a shop connects a point-of-sale system (such as Shopify or Lightspeed) or sets up a webhook, we send that system the order, invoice, shipment and catalog data the connection is for.</li>
          <li><strong>When the law requires it,</strong> or to protect the rights, property or safety of Comic Bistro, our users or others.</li>
          <li><strong>In a business transfer.</strong> If Comic Bistro is merged or sold, account information may move to the new owner, who must honor this policy.</li>
        </ul>
      </S>

      <S n={4} title="Cookies and similar technology">
        <ul>
          <li><strong>One sign-in cookie.</strong> When you sign in we set a single cookie that keeps you signed in for up to 30 days. It is essential; the portals do not work without it.</li>
          <li><strong>Browser storage.</strong> We keep a few preferences in your browser’s own storage, such as display choices. They stay on your device.</li>
          <li><strong>No advertising or analytics trackers.</strong> We do not use third-party advertising cookies or analytics scripts.</li>
          <li><strong>Embedded services.</strong> The site loads fonts from Google Fonts, and the payment checkout is served by our payment processor inside a frame. Those providers receive your IP address when their content loads and may set their own cookies under their own policies.</li>
        </ul>
      </S>

      <S n={5} title="How long we keep it">
        <p>We keep account information for as long as the account is open. Order, invoice, payout and tax records are kept for as long as the law and sound accounting require, generally seven years. Uploaded print files are kept while a title is listed and for a reasonable period afterward so reorders and claims can be handled; a publisher may ask us to delete them sooner. Server logs are kept for a limited period.</p>
      </S>

      <S n={6} title="Security">
        <p>We use encryption in transit, hashed passwords, encrypted storage for the credentials we hold, access controls for staff, and gated access to publisher and shop files. No system is perfectly secure. If a breach affects your information, we will tell you as the law requires.</p>
      </S>

      <S n={7} title="Your choices and rights">
        <ul>
          <li><strong>See and correct</strong> your details in your account or portal profile.</li>
          <li><strong>Unsubscribe</strong> from marketing email with the link in any such email. Transactional email about your orders and account will still be sent.</li>
          <li><strong>Ask for a copy or for deletion</strong> of your personal information by writing to {mail}. We will answer within 30 days. We may need to keep records the law requires us to keep, such as invoices.</li>
          <li><strong>Residents of some U.S. states and of other countries</strong> have additional rights, such as the right to know, correct, delete and to appeal a decision. We honor those requests from anyone, wherever they live, and we do not treat you differently for making one.</li>
        </ul>
      </S>

      <S n={8} title="Children">
        <p>Comic Bistro is a service for businesses and is not directed to anyone under 18. We do not knowingly collect information from children. If you believe a child has given us information, write to {mail} and we will delete it.</p>
      </S>

      <S n={9} title="Where information is processed">
        <p>Comic Bistro is based in the United States. Our servers and service providers may be located in the United States and in other countries, including in the European Union. By using the service you understand that your information may be processed in those places.</p>
      </S>

      <S n={10} title="Changes to this policy">
        <p>If we change this policy in a way that matters, we will post the new version here with a new effective date and tell account holders by email.</p>
      </S>

      <S n={11} title="Contact">
        <p>Comic Bistro, Portage, Indiana. Privacy questions and requests: {mail}.</p>
      </S>
    </LegalPage>
  );
}

/* ------------------------------------------------------------------ Returns */

export function Returns() {
  useSeo({ title: 'Returns & Refunds', description: 'How damage claims, cancellations and refunds work at Comic Bistro. Unsold wholesale copies are not returnable.' });
  return (
    <LegalPage
      title="Returns & Refunds"
      intro={<>Books are printed to the count each shop orders, so wholesale orders are not returnable and unsold copies cannot be sent back. This policy is here to make things right when something arrives wrong.</>}
    >
      <S n={1} title="Changing or canceling an order">
        <p>You can change or cancel a wholesale order in the portal until the catalog’s final order cutoff. After the cutoff the order is final: the books are being printed for you. If something has gone badly wrong after the cutoff, write to {mail} and we will see what can be done.</p>
      </S>

      <S n={2} title="Damaged, misprinted or missing copies">
        <ul>
          <li>Open a damage claim from the order in the wholesale portal. Say how many copies and what is wrong; photos help and may be requested.</li>
          <li>Please report within 14 days of delivery so we can also claim against the carrier.</li>
          <li>Misprints and transit damage on books we printed or shipped are on us, and do not cost the publisher anything.</li>
          <li>For titles shipped by the publisher, we handle the claim with you and settle it with the publisher.</li>
        </ul>
      </S>

      <S n={3} title="Unsold copies">
        <p>Unsold copies are not returnable and are not credited. Order the count you expect to sell; you can change your order freely until the final order cutoff.</p>
      </S>

      <S n={4} title="How approved claims are settled">
        <p>Our staff review every damage claim. An approved claim is settled as <strong>store credit</strong> on your account, applied automatically to your next order. Where a replacement copy makes more sense and can be printed, we may offer that instead.</p>
      </S>

      <S n={5} title="Refunds to your card">
        <p>Refunds to the original payment method are made when an order you paid for is canceled or voided by us, when you were charged in error, or when we agree that store credit is not a fair remedy (for example, when you are closing your account). Refunds go back to the card that paid, through our payment processor, and normally appear within 5 to 10 business days depending on your bank.</p>
      </S>

      <S n={6} title="For publishers">
        <p>You are never charged for unsold copies, and none are returned to you. Damage to titles you shipped yourself is deducted from your statement for the cycle in which the claim is approved. Misprints and transit damage on books we printed or shipped are never charged to you. Every adjustment appears as its own line on your statement.</p>
      </S>

      <S n={7} title="Merch shop orders">
        <p>This section covers items bought in the <Link to="/shop">shop</Link>, not wholesale book orders.</p>
        <ul>
          <li><strong>Damaged, defective or wrong item:</strong> write to {mail} within 30 days of delivery with your order number and a photo. We will replace it or refund it, including shipping.</li>
          <li><strong>Changed your mind:</strong> unused items in their original condition may be returned within 30 days of delivery for a refund of the item price. Return shipping is at your cost, and original shipping is not refunded.</li>
          <li><strong>Canceling:</strong> write to us before the order ships and we will cancel and refund it in full.</li>
          <li>Refunds go back to the card that paid, normally within 5 to 10 business days.</li>
        </ul>
      </S>

      <S n={8} title="Questions">
        <p>Write to {mail} with your order number. The full agreement is in the <Link to="/terms">Terms of Service</Link>.</p>
      </S>
    </LegalPage>
  );
}

/* ---------------------------------------------------------------- Copyright */

export function Copyright() {
  useSeo({ title: 'Copyright & Content', description: 'Comic Bistro’s content standards for listed titles and how to report copyright infringement.' });
  return (
    <LegalPage
      title="Copyright & Content"
      intro={<>Comic Bistro exists to get creators’ work into shops, so we take creators’ rights seriously. This page covers what may be listed, how mature titles are handled, and how to report material you believe infringes your rights.</>}
    >
      <S n={1} title="Publishers keep their rights">
        <p>Listing a title with Comic Bistro does not transfer ownership of anything. Publishers give us only the limited, non-exclusive license described in the <Link to="/terms">Terms of Service</Link>, and can withdraw a title at any time.</p>
      </S>

      <S n={2} title="What may be listed">
        <p>We are open to independent comics of every genre and for every audience, including work for mature readers. We do not list:</p>
        <ul>
          <li>work the publisher does not have the rights to publish, including unlicensed use of someone else’s characters, art, trademarks or likeness beyond what the law allows;</li>
          <li>sexual content involving anyone under 18, or presented as under 18;</li>
          <li>material that is illegal to print, ship or sell in the United States;</li>
          <li>content that threatens or incites violence against real people, or that reveals private information about them;</li>
          <li>anything misrepresented to shops, such as a title whose listing does not match the book.</li>
        </ul>
        <p>Parody and satire are welcome where the law protects them. The publisher is responsible for that judgment and for any claim that follows from it.</p>
        <p><strong>AI-generated and AI-assisted work is welcome.</strong> We place no restriction on how a book was made. Art, writing, lettering, colors or covers created with or by AI tools may be listed on exactly the same terms as any other work, and listings are not reviewed, labeled or ranked differently because of it. The same rules above apply to every title, however it was made.</p>
      </S>

      <S n={3} title="Mature titles">
        <p>Publishers must give every listing an accurate age rating, and the rating is shown with the title in the catalog. Shops are responsible for displaying and selling mature titles in line with the laws where they do business.</p>
      </S>

      <S n={4} title="Review and removal">
        <p>Every listing is reviewed by our staff before it appears in a catalog. We may decline or remove a listing that falls outside this policy, and may close the account of a publisher who repeatedly infringes others’ rights.</p>
      </S>

      <S n={5} title="Reporting copyright infringement">
        <p>If you believe a title, cover or other material on Comic Bistro infringes your copyright, send a notice to {mail} with the subject “Copyright notice” that includes:</p>
        <ol>
          <li>your name, address, phone number and email address;</li>
          <li>a description of the copyrighted work you say has been infringed;</li>
          <li>where the material appears on our site (the title, publisher and link);</li>
          <li>a statement that you have a good-faith belief the use is not authorized by the copyright owner, its agent or the law;</li>
          <li>a statement, under penalty of perjury, that the information in the notice is accurate and that you are the owner or are authorized to act for the owner;</li>
          <li>your physical or electronic signature.</li>
        </ol>
        <p>We will review the notice, remove or disable the material where appropriate, and tell the publisher.</p>
      </S>

      <S n={6} title="Counter-notice">
        <p>A publisher whose material was removed and who believes that was a mistake may send a counter-notice to {mail} that identifies the material and where it appeared, states under penalty of perjury a good-faith belief that it was removed by mistake or misidentification, includes the publisher’s name, address and phone number, consents to the jurisdiction of the federal court for the publisher’s district (or for Porter County, Indiana, if outside the United States), and is signed. We will pass it to the person who complained, and may restore the material unless they tell us they have gone to court.</p>
      </S>

      <S n={7} title="Trademarks and other concerns">
        <p>For trademark, likeness or other concerns about a listing, write to {mail} with the title, the publisher, and what the concern is. Knowingly false notices may carry legal liability.</p>
      </S>
    </LegalPage>
  );
}
