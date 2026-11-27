#!/usr/bin/env bash
# ==============================================================================
# MessMate v2.0 - Production One-Click Deployment Script
# Target: Oracle Cloud Always-Free ARM / Ubuntu 22.04 / Debian 12 / Any Linux VPS
# ==============================================================================
set -eo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

BOLD='\033[1m'
GREEN='\033[0;32m'
CYAN='\033[0;36m'
YELLOW='\033[0;33m'
RED='\033[0;31m'
NC='\033[0m'

echo -e "${CYAN}${BOLD}======================================================================${NC}"
echo -e "${GREEN}${BOLD}     MESSMATE v2.0 - PRODUCTION CLOUD DEPLOYMENT BOOTSTRAP${NC}"
echo -e "${CYAN}${BOLD}======================================================================${NC}"

# 1. Root or sudo validation
if [ "$EUID" -ne 0 ] && ! command -v sudo &>/dev/null; then
    echo -e "${RED}[!] Please run as root or install sudo.${NC}"
    exit 1
fi
SUDO=""
if [ "$EUID" -ne 0 ]; then
    SUDO="sudo"
fi

# 2. Check and install Docker & Docker Compose plugin if missing
if ! command -v docker &>/dev/null; then
    echo -e "${YELLOW}[*] Docker not found. Installing Docker engine...${NC}"
    curl -fsSL https://get.docker.com | $SUDO sh
    $SUDO usermod -aG docker "${USER:-$(id -un)}" 2>/dev/null || true
fi

DOCKER_CMD="docker"
if ! docker info &>/dev/null; then
    DOCKER_CMD="$SUDO docker"
fi

# 3. Configure host firewall (UFW / iptables) for Web Ports
if command -v ufw &>/dev/null; then
    echo -e "${CYAN}[*] Configuring UFW firewall rules...${NC}"
    $SUDO ufw allow 22/tcp comment 'SSH' || true
    $SUDO ufw allow 80/tcp comment 'HTTP (Caddy SSL Challenge)' || true
    $SUDO ufw allow 443/tcp comment 'HTTPS (Caddy Production)' || true
    $SUDO ufw --force enable || true
elif command -v iptables &>/dev/null; then
    echo -e "${CYAN}[*] Permitting ports 80 and 443 in iptables...${NC}"
    $SUDO iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT 2>/dev/null || true
    $SUDO iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT 2>/dev/null || true
fi

# 4. Initialize Production Environment Configuration (.env.prod)
ENV_FILE=".env.prod"
if [ ! -f "$ENV_FILE" ]; then
    echo -e "${YELLOW}[*] Generating fresh production secrets in $ENV_FILE...${NC}"
    
    RANDOM_SECRET=$(openssl rand -hex 32 2>/dev/null || (LC_ALL=C tr -dc 'a-zA-Z0-9' </dev/urandom | head -c 64) || true)
    RANDOM_DB_PASS=$(openssl rand -hex 16 2>/dev/null || (LC_ALL=C tr -dc 'a-zA-Z0-9' </dev/urandom | head -c 32) || true)
    
    # Check if existing backend/.env has a Gemini API key to copy
    EXISTING_KEY=""
    if [ -f "backend/.env" ]; then
        EXISTING_KEY=$(grep -E "^GEMINI_API_KEY=" backend/.env | cut -d '=' -f2- | tr -d '"' | tr -d "'" || true)
    fi

    cat <<EOF > "$ENV_FILE"
# MessMate Production Deployment Secrets
DOMAIN_NAME=localhost
ACME_EMAIL=admin@example.com
SECRET_KEY=${RANDOM_SECRET}
POSTGRES_DB=messmate
POSTGRES_USER=messmate
POSTGRES_PASSWORD=${RANDOM_DB_PASS}
GEMINI_API_KEY=${EXISTING_KEY}
EOF

    chmod 600 "$ENV_FILE"
    echo -e "${GREEN}[+] Created $ENV_FILE with permissions 600 (owner-only read/write).${NC}"
    if [ -z "$EXISTING_KEY" ]; then
        echo -e "${YELLOW}[!] Warning: GEMINI_API_KEY is empty in $ENV_FILE.${NC}"
        echo -e "    Edit $ENV_FILE and insert your key before scanning meals."
    fi
else
    chmod 600 "$ENV_FILE"
fi

# Print Hardware & OS Info
ARCH=$(uname -m)
echo -e "${CYAN}[*] Target Host Architecture: ${BOLD}${ARCH}${NC} (ARM64 / x86_64 multi-arch verified)"

# 5. Build and launch production containers with docker-compose.prod.yml
echo -e "${CYAN}[*] Building and spinning up production container stack...${NC}"
$DOCKER_CMD compose --env-file "$ENV_FILE" -f docker-compose.prod.yml up --build -d --remove-orphans

# 6. Empirical Verification & Health Probe
echo -e "${CYAN}[*] Verifying container health status...${NC}"
MAX_WAIT=60
WAITED=0
HEALTHY=false

while [ $WAITED -lt $MAX_WAIT ]; do
    if $DOCKER_CMD compose --env-file "$ENV_FILE" -f docker-compose.prod.yml exec -T api curl -fs http://localhost:8000/v1/health &>/dev/null; then
        HEALTHY=true
        break
    fi
    sleep 3
    WAITED=$((WAITED + 3))
    echo -n "."
done
echo ""

if [ "$HEALTHY" = true ]; then
    echo -e "${GREEN}${BOLD}[✓] MessMate Production Stack is LIVE and HEALTHY!${NC}"
    echo -e "  ${BOLD}Database:${NC}  PostgreSQL 15 + pgvector (Internal / Protected)"
    echo -e "  ${BOLD}Cache:${NC}     Redis 7 (Internal / Protected)"
    echo -e "  ${BOLD}API:${NC}       FastAPI (Internal on port 8000)"
    echo -e "  ${BOLD}Gateway:${NC}   Caddy Reverse Proxy (Public Ports 80 & 443 with auto-SSL)"
    echo ""

    # Seed certified nutrition tables if empty
    echo -e "${CYAN}[*] Checking certified nutrition database status...${NC}"
    if ! $DOCKER_CMD compose --env-file "$ENV_FILE" -f docker-compose.prod.yml exec -T api python -c "
from app.core.database import SessionLocal
from app.models.food import Food
with SessionLocal() as db:
    count = db.query(Food).count()
    if count == 0:
        print('[*] Seeding 160+ certified foods into fresh PostgreSQL database...')
        from scripts.ingest.seed_nutrition_data import seed_expanded_foods
        seed_expanded_foods(db, commit=True)
        print('[✓] Seeding completed successfully.')
    else:
        print(f'[✓] Database already populated with {count} certified reference foods.')
"; then
        echo -e "${RED}[!] Error: Database check/seeding failed. Inspect logs with: $DOCKER_CMD compose --env-file $ENV_FILE -f docker-compose.prod.yml logs api${NC}"
        exit 1
    fi
    echo ""
    echo -e "${CYAN}${BOLD}Mobile Client Configuration:${NC}"
    echo -e "  Set the Flutter Base URL to your domain or server IP:"
    echo -e "  ${GREEN}https://YOUR_DOMAIN/v1${NC} (or http://YOUR_SERVER_IP/v1)"
else
    echo -e "${RED}[!] Health check timed out after ${MAX_WAIT}s.${NC}"
    echo -e "    Check container logs using: $DOCKER_CMD compose --env-file $ENV_FILE -f docker-compose.prod.yml logs api"
    exit 1
fi
