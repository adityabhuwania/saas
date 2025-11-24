import os
from typing import Literal, Optional
from fastapi import FastAPI, Depends  # type: ignore
from fastapi.responses import StreamingResponse  # type: ignore
from pydantic import BaseModel  # type: ignore
from fastapi_clerk_auth import ClerkConfig, ClerkHTTPBearer, HTTPAuthorizationCredentials  # type: ignore
from openai import OpenAI  # type: ignore

app = FastAPI()
clerk_config = ClerkConfig(jwks_url=os.getenv("CLERK_JWKS_URL"))
clerk_guard = ClerkHTTPBearer(clerk_config)

SectionLiteral = Literal["summary", "next_steps", "email"]


class Visit(BaseModel):
    patient_name: str
    date_of_visit: str
    notes: str
    section: Optional[SectionLiteral] = None
    instruction: Optional[str] = None
    current_section: Optional[str] = None


system_prompt = """
You are provided with notes written by a doctor from a patient's visit.
Your job is to summarize the visit for the doctor and provide an email.
Reply with exactly three sections with the headings:
### Summary of visit for the doctor's records
### Next steps for the doctor
### Draft of email to patient in patient-friendly language
"""


def section_system_prompt(title: str) -> str:
    return f"""
You are updating only the section titled "{title}" in a larger medical consultation summary.
Return markdown that begins with the heading "{title}" followed by the new content for that section.
Do not include any additional sections or headings.
"""


SECTION_DETAILS: dict[SectionLiteral, dict[str, str]] = {
    "summary": {
        "title": "### Summary of visit for the doctor's records",
        "system": section_system_prompt("### Summary of visit for the doctor's records"),
    },
    "next_steps": {
        "title": "### Next steps for the doctor",
        "system": section_system_prompt("### Next steps for the doctor"),
    },
    "email": {
        "title": "### Draft of email to patient in patient-friendly language",
        "system": section_system_prompt("### Draft of email to patient in patient-friendly language"),
    },
}


def build_prompts(visit: Visit) -> tuple[str, str]:
    assistant_notes = (
        f"\nAdditional guidance from the medical assistant:\n{visit.instruction}"
        if visit.instruction
        else ""
    )

    base_context = f"""Patient Name: {visit.patient_name}
Date of Visit: {visit.date_of_visit}
Notes:
{visit.notes}
"""

    if visit.section:
        section = SECTION_DETAILS[visit.section]
        current_section = (
            f"\nCurrent version of this section:\n{visit.current_section}"
            if visit.current_section
            else ""
        )
        user_prompt = f"""{base_context}
Only regenerate the section titled "{section['title']}".
{current_section}
Return markdown that begins with "{section['title']}" and contains only the new content for that section.
{assistant_notes}
"""
        system = section["system"]
    else:
        user_prompt = f"""{base_context}
Create the summary, next steps and draft email for this visit, using the exact headings from the instructions.
{assistant_notes}
"""
        system = system_prompt

    return system, user_prompt


@app.post("/api")
def consultation_summary(
    visit: Visit,
    creds: HTTPAuthorizationCredentials = Depends(clerk_guard),
):
    user_id = creds.decoded["sub"]  # Available for tracking/auditing
    client = OpenAI()

    system_message, user_prompt = build_prompts(visit)

    prompt = [
        {"role": "system", "content": system_message},
        {"role": "user", "content": user_prompt},
    ]

    stream = client.chat.completions.create(
        model="gpt-5-nano",
        messages=prompt,
        stream=True,
    )

    def event_stream():
        for chunk in stream:
            text = chunk.choices[0].delta.content
            if text:
                lines = text.split("\n")
                for line in lines[:-1]:
                    yield f"data: {line}\n\n"
                    yield "data:  \n"
                yield f"data: {lines[-1]}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")