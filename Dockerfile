FROM node:24-alpine

WORKDIR /app

# Install production dependencies
COPY package*.json ./
RUN npm ci --only=production

# Copy source code (excluding files defined in .dockerignore/.gitignore)
COPY . .

# Expose standard daemon port
EXPOSE 9090

# Set entrypoint to run cli.js commands
ENTRYPOINT ["node", "cli.js"]
CMD ["start-daemon"]
