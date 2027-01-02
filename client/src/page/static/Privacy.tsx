import { Footer } from "../components/Footer";

export function Privacy() {
  return (
    <div className="max-w-2xl mx-auto p-4 font-lora">
      <h1 className="text-2xl font-montserrat font-semibold mb-6 text-primary-800">
        Privacy Policy
      </h1>

      <div className="space-y-6">
        <section>
          <p className="mb-4">
            We only collect and store the data we need to run Chosen Path. This
            page lists what that is, where it goes, and who can see it.
          </p>

          <p className="mb-4">
            <b>We do NOT use</b> ads, Google Analytics, advertising cookies, or
            any other such nonsense. We do count visits, without cookies; how
            that works is under "Visitor statistics" below.
          </p>

          <p className="mb-4">
            To write story text and create images, we send your story premise,
            your choices, and anything you write about yourself to{" "}
            <b>OpenAI</b> (USA). OpenAI processes this data on our behalf under
            a data processing agreement and doesn't use it for training.
            OpenAI keeps it for up to 30 days to detect abuse (longer only where
            the law requires), and we tell it not to store it for anything
            else.
          </p>

          <div className="my-6">
            <img
              src="/no-ad-cookies_medium.jpeg"
              alt='Shelves of cakes and pies around a framed sign: "No ad cookies"'
              className="w-full rounded-lg object-cover"
            />
            <p className="mt-2 text-sm text-primary-600">
              We set two cookies: one keeps forms safe, one keeps you signed in.
            </p>
          </div>

          <h2 className="text-lg font-montserrat font-semibold mt-6 mb-3 text-primary-700">
            Information We Collect
          </h2>

          <div className="space-y-4">
            <div className="p-4 bg-primary-50 rounded-lg">
              <h3 className="text-md font-montserrat font-bold mb-1">
                Your Stories and Worlds
              </h3>
              <p className="text-sm text-primary-600">
                The stories you play and the Worlds you build are stored on our
                server, so that you and your co-players can come back to them.
                That includes your premise, your choices, anything you write
                about yourself, and the text and images the AI made. A story
                that nobody has played or opened for 180 days is deleted
                automatically, together with its images. Worlds are kept until
                they are deleted. The people who run Chosen Path can read your
                stories and Worlds, for example to fix a problem or to review a
                World before it goes into the public library. To have a story, a
                World or your account deleted sooner, email us at{" "}
                <a
                  href="mailto:hello@chosenpath.ai"
                  className="text-primary-600 hover:text-primary-800 underline"
                >
                  hello@chosenpath.ai
                </a>
                .
              </p>
            </div>

            <div className="p-4 bg-primary-50 rounded-lg">
              <h3 className="text-md font-montserrat font-bold mb-1">
                Feedback
              </h3>
              <p className="text-sm text-primary-600">
                If you send us feedback, we store what you wrote so we can read
                it.
              </p>
            </div>

            <div className="p-4 bg-primary-50 rounded-lg">
              <h3 className="text-md font-montserrat font-bold mb-1">
                IP Address
              </h3>
              <p className="text-sm text-primary-600">
                We temporarily store your IP address to protect our site from
                abuse, such as attacks, account theft attempts, or excessive
                resource usage. IP addresses are only stored in memory (not in
                log files) and are automatically deleted after 24 hours. If you
                are signed in, the stories you start are counted against your
                account instead, also only in memory, and the count is dropped
                when the limit's time window ends (after 24 hours at most).
              </p>
            </div>

            <div className="p-4 bg-primary-50 rounded-lg">
              <h3 className="text-md font-montserrat font-bold mb-1">
                Visitor statistics
              </h3>
              <div className="space-y-2 text-sm text-primary-600">
                <p>
                  We count visits with <b>Pirsch</b> (Emvi Software GmbH,
                  Germany), which processes this data on our behalf under a data
                  processing agreement. When you open a page, your browser tells
                  Pirsch the page's address and the website you came from. As
                  with any web request, Pirsch also receives your IP address and
                  your browser's details. From these it calculates a visitor
                  number, so that several pages opened on the same day count as
                  one visitor. This is a form of fingerprinting. Pirsch states
                  that the calculation changes every day, so that it cannot
                  recognize you after 24 hours or on another website, that it
                  does not store your IP address, and that its servers are in
                  Germany. It keeps your browser's full identification for up to
                  30 days, apart from the visits, to tell bots from people.
                </p>
                <p>
                  We see totals: pages, referring websites, countries, regions
                  and cities (worked out from the IP address), languages,
                  browsers, operating systems and device types. We also count
                  four actions: starting a story (from a World or your own
                  premise, and for how many players), creating an account,
                  signing up for the newsletter, and clicking a donate link. We
                  never send Pirsch what you type, your story's code or which
                  World you opened.
                </p>
                <p>
                  We keep these statistics for as long as we use Pirsch. They
                  set no cookie and store nothing on your device. The legal
                  basis is our legitimate interest in knowing whether and how
                  the site is used (Art. 6(1)(f) GDPR). If you don't want to be
                  counted, switch on "Do Not Track" in your browser, or email us
                  at{" "}
                  <a
                    href="mailto:hello@chosenpath.ai"
                    className="text-primary-600 hover:text-primary-800 underline"
                  >
                    hello@chosenpath.ai
                  </a>
                  .
                </p>
              </div>
            </div>

            <div className="p-4 bg-primary-50 rounded-lg">
              <h3 className="text-md font-montserrat font-bold mb-1">
                Usage totals
              </h3>
              <p className="text-sm text-primary-600">
                We record what our AI calls cost as daily totals per kind of
                story (started with or without an account). These totals
                contain no account, IP address or story content.
              </p>
            </div>

            <div className="p-4 bg-primary-50 rounded-lg">
              <h3 className="text-md font-montserrat font-bold mb-1">
                Email Address
              </h3>
              <p className="text-sm text-primary-600">
                Providing your email address is completely optional. We only
                collect it if you choose to register an account or sign up for
                our newsletter. You don't need an account to create and play
                stories. If you sign up for the newsletter, your email address
                is stored with <b>Mailjet</b>, which sends it for us.
              </p>
            </div>
          </div>

          <h2 className="text-lg font-montserrat font-semibold mt-6 mb-3 text-primary-700">
            Information Stored on Your Device
          </h2>

          <div className="space-y-4">
            <div className="p-4 bg-primary-50 rounded-lg">
              <h3 className="text-md font-montserrat font-bold mb-1">
                Session and Authentication Tokens
              </h3>
              <p className="text-sm text-primary-600">
                For users who log into their accounts, we store authentication
                tokens on your device. These tokens are necessary to keep you
                logged in and to securely verify your identity when you interact
                with our services.
              </p>
            </div>

            <div className="p-4 bg-primary-50 rounded-lg">
              <h3 className="text-md font-montserrat font-bold mb-1">
                Story Access Codes
              </h3>
              <p className="text-sm text-primary-600">
                After creating a story or joining a multiplayer story, we store
                access codes on your device. These codes are necessary to verify
                that you are authorized to play that specific story.
              </p>
            </div>
          </div>
        </section>
      </div>

      <Footer />
    </div>
  );
}
