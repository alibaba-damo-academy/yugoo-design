# Yugoo Design roadmap

English · [简体中文](ROADMAP.zh-CN.md) · [Changelog](CHANGELOG.en.md) · [Available Kits](docs/wiki/kit-sharing.en.md#official-kits)

**After 0.4.0, our priority is to help you see the consequences of a design choice while you can still change your mind.** We want AI agents to bring you options you might have missed and leave the decision to you.

This page describes our priorities. Feedback can change the order. We haven’t assigned these goals to specific releases.

## Current focus

### Try an idea before you commit to it

In 0.4.0, you can [explore a scenario](docs/wiki/usage.en.md#view-a-scenario-experience) based on a saved design and return to the conversation. We want you to be able to bring back the exact choice you tried, the assumptions behind it, and the result you saw. You could then compare alternatives without retelling the story. Trying an option should never count as approving it.

If you already know what to change, you should be able to say it directly and skip the walkthrough.

### Expand official Kits beyond Web App

We’d like to start with **game design** and see whether another creator can reuse or adapt the method in their own project. From the same starting point, change one rule and compare the choices players have and the consequences of each. A walkthrough can show how the rule affects play. It takes playtesting to find out whether the game feels tense or fun.

You should also be able to share your adaptation while keeping the original intact. We haven’t decided which official Kit to release next.

### What would count as progress?

We want to check two things in both Web App and game design.

- Can you spot an important trade-off earlier than you would in chat alone?
- When another agent picks up the same project, does its next piece of work reflect the change you confirmed, preserve your other decisions, and leave unresolved questions for you to decide?

## Where we want to go next

- **Working with several agents.** See what each agent changed since your last approval and resolve conflicting proposals. If you undo one decision, keep unrelated edits and see which later changes need another look.
- **Maintaining a design over time.** Compare what a new version actually does with what you agreed on. Decide whether to fix the implementation or revise the design.

We’re also considering Kits for **decision modeling** and **video production**. We’d like to hear which decisions are hardest in those fields before choosing what to build next.

## Help shape the roadmap

**What choice did an agent make for you that led to rework?** [Look for a related issue](https://github.com/alibaba-damo-academy/yugoo-design/issues) or [suggest a feature](https://github.com/alibaba-damo-academy/yugoo-design/issues/new?template=feature_request.yml). Tell us what you were designing, where the agent went off course, and what would have helped you notice sooner. Please leave out private details.

If you’d like to try out a method in your own field, start with the [custom Kit tutorial](docs/wiki/custom-kit-tutorial.en.md).
