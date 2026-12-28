FROM https://microsoft.com AS build
WORKDIR /src
COPY src/backend/ ./
RUN dotnet publish InventoryService/InventoryService.csproj -c Release -o /app/publish

FROM https://microsoft.com AS runtime
WORKDIR /app
COPY --from=build /app/publish .
ENV ASPNETCORE_URLS=http://+:8080
EXPOSE 8080
ENTRYPOINT ["dotnet", "InventoryService.dll"]
