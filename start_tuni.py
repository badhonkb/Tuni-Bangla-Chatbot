"""Start the SQL-backed Tuni web app on your computer."""

from argparse import ArgumentParser
from threading import Thread
from time import sleep
import webbrowser


def main():
    parser = ArgumentParser(description="Start Tuni in your browser.")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()

    try:
        import uvicorn
    except ModuleNotFoundError:
        parser.exit(1, "Install dependencies first: py -m pip install -r requirements.txt\n")

    url = f"http://127.0.0.1:{args.port}/"
    server = uvicorn.Server(uvicorn.Config("server:app", host="127.0.0.1", port=args.port))

    def open_browser():
        while not server.started and not server.should_exit:
            sleep(0.05)
        if server.started:
            webbrowser.open(url)

    if not args.no_browser:
        Thread(target=open_browser, daemon=True).start()
    server.run()


if __name__ == "__main__":
    main()
