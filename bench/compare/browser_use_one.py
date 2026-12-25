"""One comparison run with browser-use, started by run.ts. Its own loop, prompt and browser."""
import asyncio, json, os, time
from browser_use import Agent, Browser, ChatOpenAI

async def main():
    llm = ChatOpenAI(os.environ['BENCH_MODEL'], base_url=os.environ['BENCH_LLM'], api_key='none', reasoning_effort='low')
    browser = Browser('chromium', headless=True, executable_path=os.environ['CHROME'])
    result = {'answer': '', 'at': 0}
    try:
        # judge=False: its post-run review is an extra model call that the others don't make.
        agent = Agent(os.environ['BENCH_TASK'], llm, browser=browser, mode='ultrafast', judge=False, highlight_actions=False)
        history = await agent.run(max_steps=int(os.environ['BENCH_STEPS']), timeout=540)
        result['answer'] = str(history.final_result() or '')
    except Exception as e:
        result['error'] = f'{type(e).__name__}: {e}'[:400]
    result['at'] = int(time.time() * 1000)
    print('RESULT ' + json.dumps(result), flush=True)

asyncio.run(main())
