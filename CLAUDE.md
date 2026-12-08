# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Development Commands

### Testing and Quality

```bash
npm run check:all   # Comprehensive check: build + lint + tests. Run in root (your default working directory) for client+server checks, or in `client` or `server` directory for more targeted checks.
npm run lint        # ESLint + TypeScript on all source files
npm run test:all    # Tests + test linting
```

See `/.context/testing.md` for detailed testing commands and patterns.

Don't use `npm run dev`. The site is already available on localhost:5173, and the server is already running on :3000.

### Quick Visual Check

After implementing any front-end change, perform visual checks until the task is achieved:

1. **Identify what changed** - Review the modified components/pages
2. **Navigate to affected pages** - Use `mcp__playwright__browser_navigate` to visit each changed view
3. **Verify design compliance** - Compare against `/.context/design-principles.md` and `/.context/style-guide.md`
4. **Validate feature implementation** - Ensure the change fulfills the user's specific request
5. **Check acceptance criteria** - Review any provided context files or requirements
6. **Capture evidence** - Take full page screenshot at desktop and mobile viewports of each changed view
7. **Check for errors** - Run `mcp__playwright__browser_console_messages`

The site is available at http://localhost:5173/.
To login, use username 'claude@localdevelopment.com' and password 'asdF!234'.

### Comprehensive Design Review

Invoke the `design-reviewer` subagent for thorough design validation when:

- Completing significant UI/UX features
- Before finalizing PRs/tasks with visual changes
- Needing comprehensive accessibility and responsiveness testing

### Quick Code Review

After making code changes (and only when the visual checks are done), run a quick validation:

1. **Run checks** - Check for ESLint / TS / test issues. When in doubt, use check:all in the `client` or `server` directory, or in root to check both.
2. **Verify functionality** - Test the specific feature/fix you implemented
3. **Check for obvious issues** - Review your changes for common problems

Having to remind you about lint issues is one of the most common interruptions in our workflow. Always identify and fix lint issues yourself before you treat a task as completed.

### Comprehensive Code Review

Invoke the `code-reviewer` subagent for thorough code validation when:

- Completing significant features or refactoring
- Before finalizing PRs/tasks with substantial code changes
- Needing systematic review of architecture, security, and maintainability

Take project-specific requirements into account: `.context/testing.md`.

### Content Management

- Lecture pages must stay synchronized with `/client/public/sitemap.xml`
- Update `/client/src/page/static/Privacy.tsx` whenever any tools or practices change that need to be disclosed to users

### Tests

1. Important functions and classes must have corresponding unit tests
2. Integration tests should be added for complex workflows involving multiple components

## Architecture Overview

This is a **monorepo** containing an AI-powered multiplayer interactive fiction game with three workspaces:

### Core (`/core`)

Shared TypeScript library containing:

- **Types**: Complete type definitions for stories, players, beats, outcomes, etc.
- **Models**: Domain models (`Story.ts`, `PlayerManager.ts`, `ThreadManager.ts`, etc.)
- **Utils**: Shared utilities for date handling, difficulty calculation, template processing

### Server (`/server`)

Express.js backend with:

- **WebSocket**: Real-time game orchestration via Socket.IO
- **HTTP API**: REST endpoints for CRUD operations
- **AI Integration**: OpenAI only: text through LangChain `ChatOpenAI` (`@langchain/openai`, `@langchain/core`), images through the OpenAI Images API
- **Storage**: PostgreSQL for users/metadata, JSON files for stories/templates
- **Authentication**: JWT with role-based access (user/admin)

### Client (`/client`)

React SPA with:

- **Game Interface**: Real-time multiplayer gameplay UI
- **Page System**: Public pages, library browser, template configurator
- **User System**: Authentication, account management, story archives
- **Admin Interface**: Story/template/user management

## Key Technologies

- **Frontend**: React 18, TypeScript, Vite, Tailwind CSS, React Router
- **Backend**: Express.js, Socket.IO, PostgreSQL, JWT authentication
- **AI**: LangChain, OpenAI API, image generation via the OpenAI Images API
- **Validation**: Zod schemas shared between client/server
- **Build**: Workspace-based monorepo with TypeScript compilation

## Important File Locations

### Folder Structure

- **Client Contexts**: `/admin/`, `/game/`, `/page/`, `/users/` with directory aliases
- **Resources**: Cross-context features in `/client/src/resources/RESOURCE`
- **Shared**: Common utilities in `/client/src/shared/` and `/server/src/shared/`
- **Core**: Types and utilities shared between client/server in `/core/`

### Import Aliases

- **Client**: Use Vite aliases (`game/*`, `core/*`, `shared/*`, etc.) instead of relative paths (configured in `vite.config.ts`)
- **Server**: Use TypeScript path mapping (`core/*`, `server/*`, `shared/*`, etc.) instead of relative paths (configured in `tsconfig.json`)
- **Tests**: Use relative paths in test files (e.g., `'../../../../src/game/utils/module'`)
- **Source Files**: Can use path aliases in source files - Jest automatically resolves them

### Configuration

- `/server/.env` - Server environment variables (OPENAI_API_KEY, database config)
- `/client/.env` - Client environment variables (VITE_WS_PORT)
- `/core/config.ts` - Shared configuration constants

### Game Logic

- `/core/models/Story.ts` - Central story domain model
- `/server/src/game/GameHandler.ts` - Game orchestration service
- `/client/src/game/GameService.ts` - Client-side game state management
- `/core/models/PlayerManager.ts` - Multiplayer session management

### Data Models

- `/core/types/` - Complete TypeScript definitions
- `/server/src/shared/db.ts` - Database connection and queries
- `/data/templates/` - Template JSON files and images
- `/data/stories/` - Story save files and generated images

## Additional context information

- `/.context/folder-structure.md` - More details about the folder structure of the repo
- `/.context/deployment.md` - Deployment, Workspace Dependencies, Install commands, why the server build pins its TypeScript compiler (read before touching build scripts or tsconfig `paths`)
- `/.context/api.md` - Current endpoints
- `/.context/api-dev.md` - How to create new API flows between client and server
- `/.context/storage.md` - Database schemas and file storage system, and the local development database with synthetic data (`npm run seed:dev` in `server/`, guarded to local `*_dev` databases)
- `/.context/testing.md` - Unit and integration tests, commands for checking for ESLint and TypeScript issues
- `/.context/design-principles.md` - Design principles for frontend
- `/.context/ui.md` - Style guide
- `/.context/story.md` - Story state and Story model classes
- `/.context/image-generation.md` - Image generation flows, models/settings (which env var drives which flow; the image model and quality defaults come from the owner's blind rating of 2026-09-24, so change them only on a new rating), the image-model eval harness, and the owner's rating principles for image models
- `/.context/text-model-eval.md` - Text models: every text `ChatOpenAI` must come from `shared/llm/chatModel.ts` (a closed set of model families, per-role env settings, capped retries), and prompts/schemas live in `storyTextSteps.ts`, which the eval replays. It covers the env names, the `[LLM]`/`[TurnTiming]` log lines, and how to run the capped text-model eval and its blind rating pages
- `/.context/pregenerations.md` - Flows for pregenerating possible future story states (to reduce wait times for users)
- `/.context/security.md` - Security layers and components
- `/.context/template-hiding-ids.md` - Automated story element ID generation and deferred image file operations
- `/.context/ai-transparency.md` - EU AI Act transparency record. Changing an AI feature, model, label or image pipeline? Update it in the same change. It holds roles, AI features with model ids, marking and label measures, the owner's decisions, and the open items.
- `/.context/content-safety.md` - What every story and template refuses (Art. 5 safeguards). Read it before touching the content filter, image prompts or image moderation. It covers the rule list, the fail-closed filter, the kids moderation, how failed images are hidden, and the known limits.
- `/.context/owner-alerts.md` - Owner alerts: the admin Notices page and ntfy push. Raising an alert for something new? Every alert goes through `notify()` with a catalogued kind and carries no personal data. It covers who raises which alert, the push rules (noise rule, daily cap, crash path), troubleshooting and the decision.
