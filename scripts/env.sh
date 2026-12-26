# LearnLoop shared settings, run in Cloud Shell with:
# source <(curl -s https://raw.githubusercontent.com/sazzad123-bit/com769-learnloop/main/scripts/env.sh)
export RG=rg-learnloop
export LOC=switzerlandnorth
export APP=learnloop
export SUFFIX=tq6j
export ST=st${APP}${SUFFIX}
# uni account can also see other subscriptions so pin the student one
az account set --subscription "Azure for Students"
# no keys kept here, they get pulled with az when needed
