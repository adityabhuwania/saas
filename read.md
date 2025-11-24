## Consultation Assistant – Section-Level Editing

1. **Full Summary Generation**  
   - `Generate Summary` streams the AI response from `/api/consultation`.  
   - The frontend parses the markdown headings (`### Summary…`, `### Next steps…`, `### Draft email…`) and fills each editor (Summary, Next Steps, Email) independently.

2. **Editable Sections**  
   - Each section renders its own editor card with two fields:  
     - `Assistant notes`: add tone tweaks, constraints, or clarifications.  
     - `Editable content`: freeform text area that holds the current version of that section.

3. **Targeted Regeneration**  
   - Clicking `Regenerate section` calls `/api/consultation` with `section`, `instruction`, and the `current_section` text.  
   - FastAPI/OpenAI respond with *only* the requested heading; the UI replaces that section while preserving the other two.

4. **Streaming UX**  
   - During full generation all sections show a loading state until parsing finishes.  
   - During regeneration only the targeted card shows the spinner; other sections remain interactive.

5. **Prompt Strategy**  
   - Backend builds prompts per section:
     - Full generation → multi-section system prompt.  
     - Targeted regeneration → section-specific system prompt that forbids extra headings.

6. **Auth & Access Control**  
   - Clerk `Protect` gate keeps the product page behind the `premium_subscription` plan.  
   - All API calls include the user’s JWT; FastAPI validates via `fastapi_clerk_auth`.

7. **Tech Stack Recap**  
   - **Frontend**: Next.js pages (`index.tsx`, `product..tsx`), Tailwind utility classes.  
   - **Backend**: FastAPI (`api/server.py` or `api/index.py`) streaming OpenAI responses.  
   - **AI Model**: `gpt-5-nano` via `client.chat.completions.create(stream=True)`.

Use this doc as the quick reference for how section-level editing/regeneration works across the stack.

