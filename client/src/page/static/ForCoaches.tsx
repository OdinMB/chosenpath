import {
  LandingSection,
  LandingBenefit,
  LandingHero,
  LandingFAQ,
  LandingProcess,
  Footer,
  Carousel,
} from "../components";

export function ForCoaches() {
  const exampleScenarios = [
    {
      title: "Career Transition Anxiety",
      currentSituation: "35-year-old investment banker in Mumbai, financially secure, working long hours",
      challenge:
        "Leaving high-paying finance to join Teach for India, moving to rural Maharashtra for education work",
      insights:
        "How does it feel to explain the career change to family? What daily realities of rural life feel manageable vs. overwhelming? Which aspects of teaching bring genuine fulfillment vs. frustration?",
    },
    {
      title: "Relationship Decision Making",
      currentSituation:
        "34-year-old in Osaka, 7-year relationship that's stable but emotionally unfulfilling",
      challenge:
        "Breaking engagement to explore independence and personal identity",
      insights:
        "What does independence feel like day-to-day? How do family and social pressures affect daily mood and decisions? Which aspects of single life bring liberation vs. loneliness?",
    },
  ];

  const benefits = [
    {
      imageSrc: "/landing/enter-door.jpeg",
      title: "Coachees Need to Experience, Not Just Discuss",
      description:
        "Use Chosen Path to let your coachees experience different scenarios — career transitions, relationship changes, relocations — and see how each path feels to them.",
    },
    {
      imageSrc: "/landing/digging-deep.jpeg",
      title: "You Want Deeper Insights",
      description:
        "Even deep coaching conversations can miss emotional reactions and overlooked concerns. Chosen Path turns vague scenarios into fully fleshed-out story worlds. We believe that playing one can bring up responses and blind spots worth exploring together.",
    },
    {
      imageSrc: "/landing/protective-bubble.jpeg",
      title: "You Want a Trial Run for High-Stakes Decisions",
      description:
        "Major life changes can feel overwhelming because the stakes are so high. Chosen Path is a way to try a possible future in a story before living it. We'd like to find out whether that helps coachees get a feel for their options.",
    },
  ];

  const process = [
    {
      number: 1,
      title: "Identify Scenarios with Your Coachee",
      description:
        "Together, explore potential life changes — career pivots, relationship decisions, geographic moves. Choose which scenario to explore through interactive storytelling.",
      imageSrc: "/landing/people-over-map.jpeg",
    },
    {
      number: 2,
      title: "Quick Setup or Custom World Creation",
      description: (
        <>
          Your coachee describes a possible future of their own on our{" "}
          <a
            href="/setup?step=3&category=see-your-future-self&players=1&images=true"
            className="text-link"
          >
            quick setup page
          </a>{" "}
          and plays it right away, or{" "}
          <a href="/users/signin" className="text-link">
            builds a custom story World
          </a>{" "}
          with the scenarios, challenges, and decision points of their
          situation. They can do it with your help in a session, or on their
          own as homework.
        </>
      ),
      imageSrc: "/academy/story-engine.jpeg",
    },
    {
      number: 3,
      title: "Debrief and Extract Insights",
      description:
        "Your coachee plays the story and brings it to your next session. Use their story experience as rich material for the coaching conversation. Explore their emotional reactions, decision patterns, and surprising discoveries to guide real-world planning.",
      imageSrc: "/landing/treasure-chest.jpeg",
    },
  ];

  const faqs = [
    {
      question: "How does this differ from traditional coaching exercises?",
      answer:
        "Traditional coaching relies on hypothetical discussions and visualization exercises. Chosen Path creates immersive, interactive experiences where coachees face realistic challenges and make actual decisions. We believe that this can reveal emotional responses and thought patterns that a discussion doesn't.",
    },
    {
      question: "Is this complicated to set up?",
      answer: (
        <>
          Not at all! You can start immediately by sending coachees a link to
          the{" "}
          <a
            href="/setup?step=3&category=see-your-future-self&players=1&images=true"
            className="text-link"
          >
            setup page
          </a>
          . For more customized scenarios, our worldbuilding interface uses
          plain language descriptions — no technical skills required.
        </>
      ),
    },
    {
      question: "What about privacy and confidentiality?",
      answer: (
        <>
          An OpenAI model in the USA writes the stories. OpenAI processes this
          data under a data processing agreement and doesn't use it for
          training. Stories and Worlds are
          stored on the site, where the operator can open them; write to{" "}
          <a href="mailto:hello@chosenpath.ai" className="text-link">
            hello@chosenpath.ai
          </a>{" "}
          to have one deleted.
          {"\n\n"}
          Please ensure that no personal information (real names, specific
          companies, addresses, etc.) is used when creating coaching scenarios.
          Use fictional details while maintaining the emotional and structural
          authenticity of the situation.
        </>
      ),
    },
    {
      question: "Can I customize scenarios for specific coaching goals?",
      answer: (
        <>
          Absolutely! Your coachee can{" "}
          <a href="/users/signin" className="text-link">
            build a tailored story World
          </a>{" "}
          around their specific situation — whether that's career transition
          anxiety, relationship decision-making, or major life changes — on
          their own or with your help. Visit our{" "}
          <a href="/academy" className="text-link">
            Academy
          </a>{" "}
          to learn about advanced configuration options.
        </>
      ),
    },
    {
      question: "Can I use it in a workshop or team session?",
      answer: (
        <>
          Yes.{" "}
          <a href="/users/signin" className="text-link">
            Sign in
          </a>
          , open a World, tick "Start several stories at once" and choose how
          many: 2 to 12 copies of the story, all with the same settings and
          each with its own seat codes. Everyone plays the same scenario:
          each participant in a story of their own, or small teams of two or
          three sharing one (where the World allows it). Print the seat cards
          and hand them out: participants scan the QR code or type their code
          on the home page, with no account needed. Stories started several at
          once are text-only, without unique images. A standard story runs 25
          turns, and a World can be set much shorter; we haven't timed how
          long people take. In the debrief, compare the paths people took.
        </>
      ),
    },
    {
      question: "How do I integrate this into my coaching practice?",
      answer:
        "Your coachee builds a story World about a possible future of their own, with you in a session or on their own as 'homework', plays it between sessions, and brings the experience to the next coaching call for discussion. A standard story runs 25 turns, and a World can be set much shorter; we haven't timed how long people take.",
    },
  ];

  return (
    <div className="max-w-2xl mx-auto p-4 font-lora">
      <LandingHero
        headline="Transform Coaching into Experiential Learning"
        subheadline="With Chosen Path, a client builds an AI-powered interactive story about a possible future of their own, plays it, and brings what happened to the next coaching session. We believe that living through a major life decision as a story can bring up reactions that talking about it doesn't."
        ctaPrimary={{
          text: "Give It a Try",
          link: "/setup?step=3&category=see-your-future-self&players=1&images=true",
        }}
        // ctaSecondary={{
        //   text: "Learn More",
        //   link: "/academy",
        // }}
      />

      <div className="grid md:grid-cols-3 gap-6 md:gap-4 mb-12">
        {benefits.map((benefit, index) => (
          <LandingBenefit key={index} {...benefit} />
        ))}
      </div>

      <LandingSection title="How It Works">
        <LandingProcess steps={process} />
      </LandingSection>

      <LandingSection title="Examples for Your Practice">
        <Carousel
          items={exampleScenarios.map((scenario, index) => (
            <div
              key={index}
              className="bg-white rounded-lg border border-primary-100 p-6 h-full"
            >
              <h4 className="font-semibold text-primary-800 mb-4 text-lg">
                {scenario.title}
              </h4>
              <div className="space-y-3">
                <div>
                  <p className="text-sm font-medium text-primary-700">
                    Current Situation:{" "}
                    <span className="font-normal">
                      "{scenario.currentSituation}"
                    </span>
                  </p>
                </div>
                <div>
                  <p className="text-sm font-medium text-primary-700">
                    Potential Change:{" "}
                    <span className="font-normal">{scenario.challenge}</span>
                  </p>
                </div>
                <div>
                  <p className="text-sm font-medium text-primary-700">
                    Aspects to Explore:{" "}
                    <span className="font-normal">{scenario.insights}</span>
                  </p>
                </div>
              </div>
            </div>
          ))}
          showControls={exampleScenarios.length > 1}
          showDots={exampleScenarios.length > 1}
          className="mx-auto"
        />
      </LandingSection>

      <LandingSection title="Frequently Asked Questions">
        <LandingFAQ items={faqs} />
      </LandingSection>

      <LandingSection title="Ready to Enhance Your Coaching Practice?">
        <div className="bg-primary-50 p-8 rounded-lg">
          <p className="text-xl mb-6 text-primary-700">
            We'd like to find out what this brings to coaching. Try it with a
            client and{" "}
            <a href="mailto:hello@chosenpath.ai" className="text-link">
              tell us what happened
            </a>{" "}
            (no names or client details, please).
          </p>
          <div className="flex flex-col sm:flex-row gap-4">
            <a
              href="/setup?step=3&category=see-your-future-self&players=1&images=true"
              className="inline-block bg-accent text-white px-8 py-3 rounded-lg font-semibold hover:bg-accent-dark transition-colors"
            >
              Give It a Try
            </a>
            {/* <a
              href="/academy"
              className="inline-block bg-white text-primary-700 px-8 py-3 rounded-lg font-semibold border border-primary-200 hover:bg-primary-50 transition-colors"
            >
              Learn More
            </a> */}
          </div>
        </div>
      </LandingSection>

      <Footer />
    </div>
  );
}
