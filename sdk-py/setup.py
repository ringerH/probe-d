from setuptools import setup, find_packages

setup(
    name="telemetry-tool-py",
    version="1.0.0",
    description="Python FastAPI middleware SDK for the Telemetry Tool",
    author="Antigravity",
    packages=find_packages(),
    install_requires=[
        "fastapi",
        "httpx",
    ],
    python_requires=">=3.7",
)
